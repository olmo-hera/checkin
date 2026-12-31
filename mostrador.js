/* Pantalla «Mostrador» (docs/MOSTRADOR.md): quién va llegando, para la compu de recepción.
   - Entra con la contraseña del kiosco (acción `entrar` con dispositivo «mostrador»); su token va firmado como «mostrador»
     y se guarda en `hera_mostrador_token` (nunca toca las llaves del kiosco, que vive en el mismo origen).
   - Sondeo en dos tiempos (Olmo 21-nov, ≤ 5 s desde el toque): mientras hay clases pregunta cada 3 s SOLO la señal (acción
     `senal`: 1 lectura por id, sin cálculos) y pide `llegadas` completo cuando cambia; además, `llegadas` cada 30 s de
     todos modos (check-ins del panel, «faltan por llegar», revisar si un pendiente ya se cerró). Fuera de horario, lento.
   - Cada check-in de la TABLET sale en un recuadro arriba a la derecha (~8 s, máx. 3 a la vista): nombre de pila grande,
     clase y, si trae pendiente, «ver en Por resolver». Los del panel de Wix no (no hay nadie en la tablet).
   - La lista solo lleva a quien trae pendiente, en dos bloques: «Van llegando» (su clase no ha terminado) y «Se van yendo»
     (terminó hace ≤ 45 min: alcanzarla en la puerta). Pasados los 45 min, o si el pendiente se cerró en Wix, sale.
   - Llegada nueva con la pestaña en segundo plano → notificación del sistema (Notification API). Todo lo que no se ha visto
     desde que la pestaña pasó a segundo plano va en UNA notificación resumida (un aviso nuevo nunca borra uno con pendiente);
     primero quien trae pendiente, luego primera clase. Con detalle por omisión (Olmo 21-nov, 1B); «Avisos» la hace discreta.
   - Sonido opcional: un golpe de cuenco breve (Web Audio, sin archivos), uno por tanda de llegadas, volumen bajo/medio/alto.
   - El reloj del sondeo vive en un Worker (mostrador.worker.js): Chrome frena a 1 por minuto los temporizadores de una
     pestaña oculta más de 5 min, pero no los de un Worker. Si el Worker no carga, setTimeout de siempre.
   - Con dos pestañas abiertas en la misma compu, solo UNA avisa y suena (candado en localStorage); la otra solo pinta.
   - Solo pinta con textContent/createElement (un nombre «<img onerror>» sale como texto). Ningún script de terceros.
   ?dev=1 usa /_functions-dev (el código del Editor, sin publicar). En *.localhost habla con el servidor local. */
(function (raiz) {
  'use strict';
  var ZONA = 'America/Mexico_City';
  var TOKEN_KEY = 'hera_mostrador_token', SONIDO_KEY = 'hera_mostrador_sonido', AVISOS_KEY = 'hera_mostrador_avisos', LIDER_KEY = 'hera_mostrador_lider', LEYENDA_KEY = 'hera_mostrador_leyenda', PLEGADA_KEY = 'hera_mostrador_sc_plegada';
  var VOLUMEN_KEY = 'hera_mostrador_volumen';
  var RE_FICHA = /^https:\/\/manage\.wix\.com\/dashboard\/([0-9a-f-]{36})\/contacts\/view\/([0-9a-f-]{36})$/i;
  var SITIO_WIX = '21d18206-19d9-4b9f-9cc4-3c7a471ae6c4', RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  /** Liga del subtítulo de una clase (Olmo 22-nov): la Lista de reservas de Wix filtrada por su servicio y HOY, de la más
   *  temprana a la más tarde (ahí cada reserva trae «Canjear sesión» / «Ir a la página de pago»). La vista «Administrar
   *  participantes» de una sesión no se puede ligar: su `dataCapsuleId` vive en el navegador que abrió el calendario. Se arma
   *  aquí con piezas validadas (sitio fijo, id del servicio con forma de UUID, nombre codificado); null si no hay servicio. */
  function ligaClase(c) {
    if (!c || !RE_UUID.test(String(c.servicio || ''))) return null;
    var q = 'tab=' + encodeURIComponent(JSON.stringify([{ id: 'booking-list', name: 'Citas y clases' }])) +
      '&bookingDate=TODAY&serviceName=' + encodeURIComponent(JSON.stringify([{ id: String(c.servicio).toLowerCase(), name: String(c.servicioNombre || c.disciplina || 'Clase').slice(0, 60) }])) +
      '&bookingStatus=' + encodeURIComponent(JSON.stringify([{ id: 'CONFIRMED', name: 'Confirmada' }])) + '&sort=' + encodeURIComponent('startDate asc');
    return 'https://manage.wix.com/dashboard/' + SITIO_WIX + '/bookings/bookings/bookings-list?' + q;
  }
  /** Fitpass (Olmo 23-nov): no se valida código; su check-in se hace en el admin de Fitpass, lista de asistencias. */
  var FITPASS_ASISTENCIAS = 'https://admin2.fitpass.com/attendance_lists';
  function esFitpass(n) { return /^\s*fitpass\b/i.test(String(n || '')); }
  /** «Contactar» (Olmo 23-nov): la bandeja de GHL de Hera (dominio Fityx) ya buscando su celular, como el tablero de
   *  Seguimiento. Solo 10 dígitos; la liga se arma aquí (base fija), el teléfono nunca se pinta en la pantalla. */
  var GHL_BANDEJA = 'https://app.fityxcrm.com/v2/location/Y8bfAmIsmyYKECFTyBwj/conversations/conversations?category=team-inbox&tab=all&query=';
  function ligaGHL(tel) {
    var d = String(tel || '');
    if (!/^\d{10}$/.test(d)) return null;
    return GHL_BANDEJA + d.slice(0, 3) + '+' + d.slice(3, 6) + '+' + d.slice(6);
  }
  // v3 (Olmo 21-nov): cada pastilla lleva a la vista de Wix donde se resuelve. Lista blanca: solo manage.wix.com (armada aquí
  // con la ficha ya validada) y el permalink de una nota de #recepcion. Pestaña «Suscripciones» de la ficha (verificado en
  // Chrome el 21-nov). La sesión de la clase no tiene liga estable: la lista de reservas filtrada por ella es lo más cerca.
  var RE_SLACK = /^https:\/\/herazenter\.slack\.com\/archives\/[A-Z0-9]{8,12}\/p\d{16}$/;
  var TAB_SUSCRIPCIONES = 'efee1eb7-361a-4608-a229-9b2665ad668b';
  var DESTINOS = { canjear: '⋯ → Gestionar participantes → Canjear sesión', cobrar: '⋯ → Gestionar participantes → cobrar',
    suscripciones: 'abrir sus suscripciones', 'otra-ficha': 'abrir esa ficha', nota: 'abrir la nota en Slack' };
  var ELEMENTOS = { FUEGO: 1, AGUA: 1, AIRE: 1, TIERRA: 1 };
  var RE_ID_SENAL = /^[A-Za-z0-9_-]{6,80}$/;
  /** ¿`k` es una llave PROPIA de `o`? («constructor» o «__proto__» no pasan como color o elemento.) */
  function tiene(o, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k); }
  var MARCA_NUEVA_MS = 90000;                  // cuánto dura el resaltado de una llegada nueva
  var YENDO_MS = 45 * 60000;                   // «Se van yendo»: su clase terminó hace ≤ 45 min; después sale de la lista
  var TOPE_BLOQUE = 12;                        // renglones por bloque («+N más» abajo)
  var RECUADRO_MS = 45000;                     // cuánto dura el recuadro de una llegada de la tablet (Olmo 23-nov: 45 s, antes 8)
  var RECUADROS_VISIBLES = 5;                  // máx. a la vista, del check-in más nuevo arriba; las demás «+N» (su reloj corre al verse)
  var PUNTO_PARPADEA_MS = 60000;               // el punto verde de la última llegada parpadea 1 min (Olmo 23-nov)
  var RECUADROS_TOPE = 10;                     // en la cola, como mucho 8 (una clase de Fitpass que llega junta no se eterniza)
  var RECUADRO_RECIENTE_MS = 3 * 60000;        // al volver la conexión no se anuncia como «hizo check-in» lo de hace rato
  // El recuadro sale de la señal; la LISTA espera a que Bookings muestre el ATTENDED (revisión 21-nov M3): si la señal trajo
  // una llegada que la lista todavía no tiene, relecturas con espera creciente hasta verla (≈ 18 s tras la primera lectura);
  // si no trae ninguna nueva (una retirada de la lista, una señal vieja sin lista), hasta 3 si nada cambió.
  var ESPERAS_FRESCO = [2.1, 3, 5, 8];         // el tope del servidor es 1 «llegadas» cada 2 s
  var REINTENTOS_CAMBIO = 3;
  var ESPERADA_MS = 25000;                     // una llegada de la señal que la lista no trae en 25 s ya no se busca
  var SILENCIO_MS = 90000;                     // falla pasajera de Wix (`f`): la cola de la tablet reintenta cada ~20 s
  // v3.1 (caso real 21-nov, 17:22): el renglón PROVISIONAL de «Por resolver» (de la señal, con los pendientes que ya calculó
  // el 🛎️) dura hasta que la lista trae su detalle; si la lista nunca la trae (Bookings muy atrás, o la quitaron en el
  // panel), se va a los 5 min de su check-in.
  var PROVISIONAL_MS = 5 * 60000;
  var RE_CODIGO = /^[a-z-]{2,24}(?::[a-z0-9áéíóúñ*-]{1,24})?$/;
  var DETALLE_PRONTO_SEG = 2.1;                // una llegada nueva sin detalle (la lectura por la señal no lo calcula): otra vez a los 2.1 s
  var ESPERA_ERROR_SEG = 30;
  var TIEMPO_FETCH_MS = 20000;                 // una consulta colgada (wifi) se corta a los 20 s…
  var TIEMPO_SENAL_MS = 5000;                  // …y una señal (1 lectura por id) a los 5 s: no frena el repaso hasta 20 s
  var GRACIA_VIGIA_MS = 60000;                 // si pasó 1 min de la hora en que tocaba el sondeo, la pantalla se pone en rojo
  var LATIDO_VIEJO_MS = 20 * 60000;            // Ideas v3: con clases en horario, la tablet lleva más de 20 min sin pedir datos
  var LIDER_VENCE_MS = 90000;                  // la pestaña que avisa debe renovar su candado cada 90 s
  var TAG_AVISO = 'hera-mostrador', TAG_PENDIENTE = 'hera-mostrador-pend', TAG_ESPERA = 'hera-mostrador-espera', TAG_COACH = 'hera-mostrador-coach';
  var COACH_KEY = 'hera_mostrador_coach', COACH_ANTES_MS = 10 * 60000;   // Olmo 23-dic: 10 min antes de su clase, cuando va llegando
  var TEXTOS = {
    vacio: 'Todavía no llega nadie hoy.',
    sinProximas: 'Ninguna clase está por empezar.',
    sinHoras: 'No se pudo leer la hora de llegada: el orden es aproximado.',
    clave: 'Contraseña incorrecta.',
    muchos: 'Demasiados intentos. Espera 10 minutos.',
    red: 'No se pudo conectar. Revisa el internet.',
    cerrado: 'El kiosco está cerrado en Wix (falta su contraseña).',
    otraVez: 'La pantalla necesita la contraseña otra vez.',
    atrasada: 'Sin datos nuevos desde',
    permisoNo: 'Los avisos están bloqueados en este navegador. En docs/MOSTRADOR.md dice cómo activarlos.',
    sinNotif: 'Este navegador no da avisos del sistema; deja esta pestaña a la vista.'
  };

  // ------------------------------------------------------------------ utilidades puras
  function apiUrl(loc) {
    var host = (loc && loc.hostname) || '';
    if (/\.localhost$/.test(host)) return '/_functions/checkinApi';
    var dev = /[?&]dev(=|&|$)/.test((loc && loc.search) || '');
    return 'https://www.herazenter.com/' + (dev ? '_functions-dev' : '_functions') + '/checkinApi';
  }
  function hora(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d)) return '';
    try { return d.toLocaleTimeString('es-MX', { timeZone: ZONA, hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s+/g, ' ').replace(/\s?a\.\s?m\./i, ' am').replace(/\s?p\.\s?m\./i, ' pm'); }
    catch (_) { return d.toISOString().slice(11, 16); }
  }
  /** «Reformer 7:30 am» (sin «Pilates» para que quepa en la notificación). */
  function claseCorta(c) {
    var d = String((c && c.disciplina) || 'Clase').replace(/^Pilates\s+/i, '');
    return d + ' ' + hora(c && c.inicio);
  }
  var prioridadDe = function (det) {
    if (!det) return 3;
    if (det.pendientes && det.pendientes.length) return 1;
    if ((det.insignias || []).some(function (x) { return x.tipo === 'primera'; }) || det.agendo) return 2;   // Olmo 4-dic: 💳 como la 🌱
    return 3;
  };
  /** «Daniela Salcido Pérez» → «Daniela Salcido» (Olmo 23-nov: el primer apellido completo, ya no la inicial). */
  function nombreCorto(n) {
    var ps = String(n || '').trim().split(/\s+/).filter(Boolean);
    if (!ps.length) return 'Alumna';
    return ps.length === 1 ? ps[0] : ps[0] + ' ' + ps[1];
  }
  /** Lo más importante de una llegada para la notificación: su pendiente, o 🌱, o 🎂, o nada.
   *  `detallado` = el modo «Avisos: con detalle» (dice CUÁL pendiente); si no, solo «trae pendiente». */
  function resaltado(t, detallado) {
    var det = t.detalle;
    if (det && det.pendientes && det.pendientes.length) return detallado ? det.pendientes.map(etiquetaAviso).join(' · ') : '⚠ trae pendiente';
    // Por la señal: se sabe que trae y (v3.1) CUÁL, con los códigos que calculó el 🛎️ en el check-in.
    if (!det && t.senal && t.senal.p) return detallado && (t.senal.temas || []).length ? t.senal.temas.map(etiquetaAviso).join(' · ') : '⚠ trae pendiente';
    if (det && (det.insignias || []).some(function (x) { return x.tipo === 'primera'; })) return textoPrimera(det);
    if (det && det.agendo) return '💳 quedó en pagar su plan hoy';
    if (det && (det.insignias || []).some(function (x) { return x.tipo === 'cumple'; })) return '🎂 cumple hoy';
    return '';
  }
  /** Lo que dice la notificación de un pendiente: el MISMO tema que su pastilla («💵 Su plan está en otra ficha»); un
   *  servidor viejo sin tema usa su etiqueta. */
  function etiquetaAviso(p) {
    if (p && p.tema) return (p.icono ? String(p.icono) + ' ' : '') + String(p.tema);
    return String((p && p.etiqueta) || 'pendiente');
  }
  /** Cuerpo de una llegada sin nada que resaltar: «Sin pendientes» SOLO si de verdad llegó su detalle. */
  function sinNada(t) { return t.detalle ? 'Sin pendientes' : t.senal ? 'hizo check-in' : 'Sin detalle todavía · revisa la pantalla'; }

  /** Mezcla una respuesta de `llegadas` con lo que ya hay. Devuelve { estado, nuevas, llegaron, cambio }:
   *  - `llegaron` = tarjetas vistas por primera vez (para el recuadro y el cuenco: en cuanto se ven, con o sin detalle);
   *  - `nuevas` = las que ya se pueden notificar. Una llegada nueva que vino SIN detalle (falló el cálculo en el servidor)
   *    espera UN sondeo a que llegue antes de avisar; si tampoco llega, se avisa igual («Sin detalle todavía»), nunca
   *    «Sin pendientes»;
   *  - `cambio` = llegó o se fue alguien (la relectura tras la señal ya no hace falta).
   *  En la PRIMERA carga desde que se abrió la pantalla no hay ni «nuevas» ni «llegaron»: no se avisa de lo de toda la mañana.
   *  Si el servidor manda otra vez el detalle de una tarjeta, gana el nuevo. `abiertos` (revisión: ¿ya se cerró en Wix?) quita
   *  de su detalle los pendientes que ya no siguen abiertos. Con `ligera` (lectura por la señal: el servidor aplazó el
   *  detalle de las recién llegadas), la que no trae detalle sigue esperando: no se avisa «Sin detalle todavía». */
  function cerrarPendientes(det, abiertos) {
    if (!det || !Array.isArray(det.pendientes) || !Array.isArray(abiertos)) return det;
    var out = {}, k;
    for (k in det) if (Object.prototype.hasOwnProperty.call(det, k)) out[k] = det[k];
    // La llave es el tipo; una 📝, `nota:<acción>` (dos notas de la misma clienta se cierran por separado con su botón).
    // `nota:*`: el servidor no pudo leer las notas, ninguna 📝 se da por cerrada.
    var notasSinLeer = abiertos.indexOf('nota:*') >= 0;
    out.pendientes = det.pendientes.filter(function (p) {
      if (!p) return false;
      var l = String(p.llave || p.tipo);
      return abiertos.indexOf(l) >= 0 || (notasSinLeer && l.indexOf('nota:') === 0);
    });
    return out;
  }
  function combinar(estado, resp) {
    var e = estado || { dia: null, cursor: null, tarjetas: [], vistos: {}, esperan: {}, cargado: false };
    var cambioDia = e.dia !== resp.dia;
    var previas = {}, vistos = cambioDia ? {} : e.vistos, esperan = cambioDia ? {} : (e.esperan || {}), siguen = {}, i;
    if (!cambioDia) for (i = 0; i < e.tarjetas.length; i++) previas[e.tarjetas[i].id] = e.tarjetas[i];
    var tarjetas = [], nuevas = [], llegaron = [], antes = 0;
    for (var pk in previas) if (Object.prototype.hasOwnProperty.call(previas, pk)) antes++;
    var ls = Array.isArray(resp.llegadas) ? resp.llegadas : [];
    for (i = 0; i < ls.length; i++) {
      var l = ls[i], p = previas[l.id], t = {};
      for (var k in l) if (Object.prototype.hasOwnProperty.call(l, k)) t[k] = l[k];
      if (t.detalle === undefined) t.detalle = p ? p.detalle : undefined;   // el servidor solo manda el detalle de las nuevas
      if (t.muestra === undefined && p) {                        // la lectura por la señal no trae las marcas
        t.muestra = p.muestra; t.muestraEn = p.muestraEn;
        t.muestraRazon = p.muestraRazon; t.muestraNota = p.muestraNota; t.muestraDescartada = p.muestraDescartada; t.muestraProxima = p.muestraProxima;   // Olmo 4-dic
      }
      // Olmo 24-nov: sin dato del check-in en su app (lectura por la señal, o null = no se pudo leer), se conserva el anterior.
      if (t.marketOk == null && p && typeof p.marketOk === 'boolean') { t.marketOk = p.marketOk; t.marketOkEn = p.marketOkEn; }
      // Revisión 3: un «sin tocar» (false sin hora = no hay documento) nunca es más nuevo que una marca CON hora (esos documentos
      // no se borran el mismo día): es la caché de 15 s de otra instancia o una réplica atrasada. Se conserva la marca.
      if (t.marketOk === false && !t.marketOkEn && p && typeof p.marketOk === 'boolean' && p.marketOkEn) { t.marketOk = p.marketOk; t.marketOkEn = p.marketOkEn; }
      if (t.u === undefined && p) t.u = p.u;   // su clase anterior: otra instancia (sin su historial) puede no mandarla
      if (Array.isArray(l.abiertos)) t.detalle = cerrarPendientes(t.detalle, l.abiertos);
      delete t.abiertos;
      t.prioridad = prioridadDe(t.detalle);
      t.desde = p ? p.desde : Date.now();
      t.nueva = p ? !!p.nueva : false;
      var primeraVez = !vistos[l.id];
      if (primeraVez) vistos[l.id] = 1;
      if (e.cargado && primeraVez) llegaron.push(t);
      if (e.cargado && (primeraVez || esperan[l.id])) {
        if (t.detalle === undefined && (primeraVez || resp.ligera)) siguen[l.id] = 1;   // un sondeo (no ligero) más por su detalle
        else nuevas.push(t);
      }
      tarjetas.push(t);
    }
    // Olmo 24-nov (revisión 1): con más llegadas que las que trae la lista (tope de 80), el marketplace sin confirmar que ya no
    // vino se conserva: un TotalPass con contacto propio que esa instancia no sabe que es de marketplace. Revisión 2: también
    // en la lectura ligera (la de la señal; si no, la perdía y el repaso siguiente ya no la tenía de dónde sacar), y SOLO la de
    // contacto propio: la de contacto compartido («Fitpass») el servidor siempre la manda pasado el tope; si no viene, su
    // check-in se deshizo en Wix y se va.
    if (!cambioDia && Number(resp.total) > ls.length) {
      var hay = {};
      for (i = 0; i < ls.length; i++) hay[ls[i].id] = 1;
      // `conservada` (revisión 2-dic): no vino en esta lista; si al confirmarla el servidor dice que ya no es llegada, se quita.
      for (i = 0; i < e.tarjetas.length; i++) { var q = e.tarjetas[i]; if (!hay[q.id] && !q.market && porConfirmarMarket(q)) { if (!q.conservada) { var c2 = {}; for (var k2 in q) if (Object.prototype.hasOwnProperty.call(q, k2)) c2[k2] = q[k2]; c2.conservada = true; q = c2; } tarjetas.push(q); } }
    }
    nuevas.sort(function (a, b) { return a.prioridad - b.prioridad; });
    var siguenTodas = tarjetas.filter(function (t) { return previas[t.id]; }).length;
    var cambio = !!llegaron.length || siguenTodas !== antes || tarjetas.length !== antes;
    return { estado: { dia: resp.dia, cursor: resp.cursor || (cambioDia ? null : e.cursor), tarjetas: tarjetas, vistos: vistos, esperan: siguen, cargado: true,
      proximas: conMarcasPrevias(Array.isArray(resp.proximas) ? resp.proximas : [], cambioDia ? [] : e.proximas), horas: resp.horas !== false,
      sinPagina: leerSinPagina(resp.sinPagina) || (cambioDia ? [] : (e.sinPagina || [])),
      total: Number(resp.total) > tarjetas.length ? Number(resp.total) : tarjetas.length, rezago: Number(resp.rezagoPanel) > 0,
      ahora: resp.ahora || null,
      // v3: conteo por clase (subtítulos), latido de la tablet (la lectura por la señal no lo trae: se conserva) y si hay clases.
      clases: Array.isArray(resp.clases) ? resp.clases : (cambioDia ? [] : (e.clases || [])),
      tablet: resp.tablet !== undefined ? resp.tablet : (cambioDia ? null : (e.tablet || null)),
      activo: resp.sondeo ? !!resp.sondeo.activo : (cambioDia ? true : e.activo !== false) }, nuevas: nuevas, llegaron: llegaron, cambio: cambio };
  }

  /** Junta lo que no se ha visto (por id, sin repetir) mientras la pestaña sigue en segundo plano: el resumen sale de TODO
   *  eso, así un aviso nuevo sin pendiente no borra el de quien sí traía. Se vacía al volver a la pestaña. */
  function acumular(sinVer, nuevas) {
    var out = (sinVer || []).slice(), pos = {};
    out.forEach(function (t, i) { pos[t.id] = i; });
    // La misma llegada otra vez (primero por la señal, luego con su detalle): gana la más nueva, en su lugar.
    (nuevas || []).forEach(function (t) { if (pos[t.id] != null) out[pos[t.id]] = t; else { pos[t.id] = out.length; out.push(t); } });
    return out;
  }

  /** Una sola notificación. 1 llegada: «Llegó Clienta A. · Reformer 7:30 am» + «⚠ trae pendiente» (o, con detalle,
   *  «💳 pago pendiente»). Varias: «Llegaron 3 · Reformer 7:30 am» y en el cuerpo primero quien trae pendiente o es
   *  primera clase. `tag`: las que traen pendiente usan su propia etiqueta (una sin pendiente no la puede pisar).
   *  `fija` (se queda hasta cerrarla) solo en modo discreto: no dice qué pendiente ni el apellido. */
  function resumenNotificacion(nuevas, opciones) {
    var detallado = !!(opciones && opciones.detallado);
    var xs = (nuevas || []).slice().sort(function (a, b) { return (a.prioridad || 3) - (b.prioridad || 3); });
    if (!xs.length) return null;
    var urgente = xs.some(function (t) { return t.prioridad === 1; });
    var fin = function (n) { n.urgente = urgente; n.tag = urgente ? TAG_PENDIENTE : TAG_AVISO; n.fija = urgente && !detallado; return n; };
    if (xs.length === 1) {
      var t = xs[0];
      return fin({ titulo: 'Llegó ' + nombreCorto(t.nombre) + ' · ' + claseCorta(t.clase), cuerpo: resaltado(t, detallado) || sinNada(t) });
    }
    var clases = {}, nClases = 0;
    xs.forEach(function (x) { var k = claseCorta(x.clase); if (!clases[k]) { clases[k] = 1; nClases++; } });
    var titulo = 'Llegaron ' + xs.length + ' · ' + (nClases === 1 ? claseCorta(xs[0].clase) : nClases + ' clases');
    var conAlgo = xs.filter(function (x) { return resaltado(x, detallado); }), sinAlgo = xs.filter(function (x) { return !resaltado(x, detallado); });
    var partes = conAlgo.slice(0, 3).map(function (x) { return nombreCorto(x.nombre) + ': ' + resaltado(x, detallado); });
    var resto = conAlgo.length - Math.min(3, conAlgo.length) + sinAlgo.length;
    var nombres = sinAlgo.slice(0, conAlgo.length ? 0 : 3).map(function (x) { return nombreCorto(x.nombre); });
    if (nombres.length) partes.push(nombres.join(', '));
    resto -= nombres.length;
    if (resto > 0) partes.push('y ' + resto + ' más');
    return fin({ titulo: titulo, cuerpo: partes.join(' · ') });
  }

  /** ¿Esta pestaña es la que avisa? Sí si nadie tiene el candado, si es suyo o si el de otra venció (90 s sin renovar). */
  function soyLider(valor, miId, ahoraMs) {
    var v = null;
    try { v = valor ? JSON.parse(valor) : null; } catch (_) { v = null; }
    if (!v || typeof v.id !== 'string' || !Number.isFinite(v.t)) return true;
    return v.id === miId || ahoraMs - v.t > LIDER_VENCE_MS || v.t > ahoraMs + LIDER_VENCE_MS;
  }

  /** ¿El sondeo ya se atrasó? (consulta colgada, Worker muerto, compu dormida): pasó 1 min de cuando tocaba. */
  function atrasado(ahoraMs, tocaba) { return !!tocaba && ahoraMs > tocaba + GRACIA_VIGIA_MS; }

  /** Título de la pestaña: «⚠ …» si hay un problema (sin conexión, contraseña), «(3)» con las que no se han visto. */
  function tituloDe(base, sinVer, alerta) {
    return (alerta ? '⚠ ' + alerta + ' · ' : '') + (sinVer ? '(' + sinVer + ') ' : '') + base;
  }

  /** Corta una promesa a los `ms` (la consulta colgada ya no congela la pantalla en verde). */
  function conTiempo(p, ms, alCortar, reloj) {
    var st = (reloj && reloj.setTimeout) || setTimeout, ct = (reloj && reloj.clearTimeout) || clearTimeout;
    return new Promise(function (ok, mal) {
      var h = st(function () { try { if (alCortar) alCortar(); } catch (_) {} mal(new Error('tiempo')); }, ms);
      p.then(function (v) { ct(h); ok(v); }, function (e) { ct(h); mal(e); });
    });
  }

  /** ¿La pestaña está en segundo plano? (oculta, o la ventana no tiene el foco: recepción está en Wix o en WhatsApp). */
  function enSegundoPlano(doc) {
    if (!doc) return false;
    if (doc.hidden || doc.visibilityState === 'hidden') return true;
    return typeof doc.hasFocus === 'function' ? !doc.hasFocus() : false;
  }

  // ------------------------------------------------------------------ pintar (sin red: se prueba en Node con un DOM falso)
  function el(doc, tag, cls, texto) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (texto != null) e.textContent = String(texto);
    return e;
  }
  function vaciar(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function nombreNodo(doc, nombre, ficha, cls) {
    var n;
    if (ficha && RE_FICHA.test(String(ficha))) { n = el(doc, 'a', cls, nombre); n.href = String(ficha); n.target = '_blank'; n.rel = 'noopener noreferrer'; }
    else n = el(doc, 'span', cls, nombre);
    return n;
  }

  /** Tema de un pendiente para su pastilla: { icono, tema, accion, urgencia, color } (lo manda el servidor). Si no viene
   *  (servidor viejo), se arma con su texto: lo de antes de «→» es el tema y lo de después la acción. */
  var COLORES = { pago: 1, canje: 1, offline: 1, pausa: 1, nota: 1, neutro: 1, primera: 1, cumple: 1, aviso: 1, equipo: 1 };
  function temaDe(p) {
    if (p && p.tema) {
      var x = { icono: String(p.icono || ''), tema: String(p.tema), accion: String(p.accion || ''), urgencia: Number(p.urgencia) || 6,
        color: tiene(COLORES, p.color) ? p.color : 'neutro', texto: p.texto };
      if (p.ficha && RE_FICHA.test(String(p.ficha))) x.ficha = String(p.ficha);   // 💵 plan en otra ficha: liga a ESA ficha
      if (tiene(DESTINOS, p.destino)) x.destino = p.destino;                       // a qué vista de Wix lleva (v3)
      if (p.destino === 'nota' && RE_SLACK.test(String(p.liga || ''))) x.liga = String(p.liga);
      return x;
    }
    var partes = String((p && (p.texto || p.etiqueta)) || 'Pendiente').split(/\s*→\s*/);
    return { icono: '', tema: partes[0], accion: partes[1] || '', urgencia: 6, color: 'neutro', texto: p && p.texto };
  }
  /** Pastillas de una llegada, en orden: sus pendientes (más urgente primero), luego 🌱 primera clase, 🎂 cumple, el
   *  marketplace (su check-in en Fitpass) y los avisos de renovar (🔚 ⏳, pastilla gris chica: son oportunidad de venta y en la
   *  línea gris se cortaban). Lo demás (⭐, años, plan, saldo) va en la línea gris. */
  function pastillasDe(t) {
    var det = t.detalle || null, out = [];
    if (!det) return out;
    if (det.sinDetalle) return [{ icono: '', tema: 'Sin detalle', accion: 'revisar su ficha', color: 'neutro', texto: (det.avisos || [])[0] }];
    (det.pendientes || []).map(temaDe).sort(function (a, b) { return a.urgencia - b.urgencia; }).forEach(function (x) { out.push(x); });
    equipoDe(t).forEach(function (x) { out.push({ icono: '', tema: textoEquipo(x), accion: 'no se cobra', color: 'equipo', texto: TEXTO_EQUIPO }); });
    var ins = det.insignias || [];
    if (ins.some(function (x) { return x.tipo === 'primera'; })) out.push({ icono: '🌱', tema: 'Primera clase', accion: '', color: 'primera', texto: 'Es su primera clase en Hera: recibirla' });
    // Olmo 4-dic: «Reservó otra clase» en su muestra y hoy vino sin plan de clases activo. Revisión 3 (4-dic): ya marcada
    // (y sin corregir) no sigue pidiendo cobrar: su marca sale aparte (renglón: marcaMuestraNodo; sin renglón: el chip).
    if (det.agendo && !det.market && !t.market && porMarcarMuestra(t)) out.push({ icono: '💳', tema: 'Quedó en pagar su plan hoy', accion: 'su muestra: ' + fechaSemana(Date.parse(det.agendo.muestra)),
      color: 'pago', texto: 'En su clase muestra no compró pero dejó agendada otra clase para pagar ahí su plan o membresía: es hoy' });
    if (ins.some(function (x) { return x.tipo === 'cumple'; })) out.push({ icono: '🎂', tema: 'Cumple', accion: '', color: 'cumple', texto: 'Cumple años hoy: felicitarla' });
    if (det.market || t.market) out.push({ icono: '🎟️', tema: String(det.plan || t.nombre || 'Marketplace'), accion: 'hacer su check-in en su plataforma', color: 'neutro', texto: (det.avisos || [])[0] });
    else if (det.sinFicha) out.push({ icono: '', tema: 'Sin ficha en Wix', accion: 'revisar', color: 'neutro', texto: (det.avisos || [])[0] });
    else (det.avisos || []).forEach(function (a) { out.push({ icono: '', tema: String(a), accion: '', color: 'aviso', texto: String(a) }); });
    return out;
  }
  /** Liga de una pastilla a la vista donde se resuelve (v3), o null. Se arma AQUÍ con piezas validadas (lista blanca): el
   *  sitio y el contacto salen de su ficha (RE_FICHA), las pestañas son fijas y el nombre va codificado; de fuera solo entra
   *  el permalink de una nota de #recepcion (RE_SLACK) y la OTRA ficha (RE_FICHA).
   *  - canjear / cobrar → la lista de reservas filtrada por ella (cada reserva dice «Estado del pago»; «⋯ → Gestionar
   *    participantes» abre la sesión, donde está «Canjear sesión»);
   *  - suscripciones → su ficha en la pestaña Suscripciones; otra-ficha → la otra ficha; nota → la nota en Slack. */
  function ligaDe(x, t) {
    if (!x || !tiene(DESTINOS, x.destino)) return null;
    if (x.destino === 'nota') return RE_SLACK.test(String(x.liga || '')) ? String(x.liga) : null;
    if (x.destino === 'otra-ficha') return x.ficha && RE_FICHA.test(String(x.ficha)) ? String(x.ficha) : null;
    var ficha = String((t && t.detalle && t.detalle.ficha) || ''), m = RE_FICHA.exec(ficha);
    if (!m) return null;
    if (x.destino === 'suscripciones') return ficha + '?tab_name=' + TAB_SUSCRIPCIONES;
    var tab = JSON.stringify([{ id: 'booking-list', name: 'Citas y clases' }]);
    var quien = JSON.stringify([{ id: m[2].toLowerCase(), name: String((t && t.nombre) || 'Clienta').slice(0, 80) }]);
    return 'https://manage.wix.com/dashboard/' + m[1].toLowerCase() + '/bookings/bookings/bookings-list?tab=' + encodeURIComponent(tab) + '&contact=' + encodeURIComponent(quien);
  }
  // v3.1: equipo y Lobas (alta_bloqueados o plan Lobas): no se les cobra, así que el 💵 se calla (y nunca va a Slack). En el
  // Mostrador sale como pastilla gris informativa «equipo · 💵 sin canjear»: no ocupa «Por resolver» (va como chip en el
  // subtítulo de su clase) ni lanza «trae pendiente» (decisión documentada en docs/MOSTRADOR.md, v3.1).
  var TEXTO_EQUIPO = 'Del equipo o Lobas: no se le cobra (informativo)';
  function equipoDe(t) { var d = t && t.detalle; return (d && Array.isArray(d.equipo) ? d.equipo : []).filter(function (x) { return x && x.tema; }); }
  function minuscula(x) { var s = String(x || ''); return s ? s.charAt(0).toLocaleLowerCase('es-MX') + s.slice(1) : s; }
  function textoEquipo(x) { return 'equipo · ' + (x.icono ? String(x.icono) + ' ' : '') + minuscula(x.tema); }
  /** Las 1–2 primeras pastillas en texto corto («💵 Sin canjear · +1»), para el recuadro. */
  function etiquetas(ps) { var xs = (ps || []).slice(0, 2).map(etiquetaAviso); if ((ps || []).length > 2) xs.push('+' + (ps.length - 2)); return xs.join(' · '); }
  /** v3.1: el catálogo código → pastilla que manda el servidor (`catalogo`, una vez), validado: texto corto, color y destino
   *  conocidos (la 📝 y «otra ficha» sin destino: su liga solo viene con el detalle). */
  function leerCatalogo(c) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
    var out = {}, n = 0;
    for (var k in c) {
      if (!Object.prototype.hasOwnProperty.call(c, k) || !RE_CODIGO.test(k) || n >= 80) continue;
      var x = c[k];
      if (!x || typeof x !== 'object' || typeof x.tema !== 'string' || !x.tema || x.tema.length > 60) continue;
      out[k] = { icono: String(x.icono || '').slice(0, 8), tema: x.tema, accion: String(x.accion || '').slice(0, 80), urgencia: Number(x.urgencia) || 6,
        color: tiene(COLORES, x.color) ? x.color : 'neutro' };
      if (tiene(DESTINOS, x.destino) && x.destino !== 'nota' && x.destino !== 'otra-ficha') out[k].destino = x.destino;
      n++;
    }
    return n ? out : null;
  }
  function codigosDe(xs) {
    var out = [];
    (Array.isArray(xs) ? xs : []).forEach(function (x) { if (typeof x === 'string' && RE_CODIGO.test(x) && out.indexOf(x) < 0 && out.length < 6) out.push(x); });
    return out;
  }
  /** Códigos de la señal → pastillas (con el catálogo). Uno que no está usa el de su tipo («reserva:cobrar» → «reserva»); sin
   *  catálogo (servidor viejo), nada: el recuadro dice «trae pendiente» a secas. */
  function temasDeCodigos(cs, cat) {
    if (!cat) return [];
    return codigosDe(cs).map(function (k) {
      var tipo = k.split(':')[0], x = (tiene(cat, k) && cat[k]) || (tiene(cat, tipo) && cat[tipo]) || (tipo === 'nota' && tiene(cat, 'nota:otra') && cat['nota:otra']) || null;
      var o = x ? { tipo: tipo, icono: x.icono, tema: x.tema, accion: x.accion, urgencia: x.urgencia, color: x.color } : { tipo: tipo, icono: '', tema: 'Pendiente', accion: 'revisar su ficha', urgencia: 6, color: 'neutro' };
      if (x && x.destino) o.destino = x.destino;
      return o;
    }).sort(function (a, b) { return a.urgencia - b.urgencia; });
  }
  /** La señal de una llegada para su recuadro: { p, e } y, si los trae (v3.1), sus temas y lo callado por ser del equipo. */
  function senalDe(e, cat) {
    var sn = { p: e.p ? 1 : 0, e: e.e }, ts = temasDeCodigos(e.t, cat), eq = temasDeCodigos(e.q, cat);
    if (ts.length) sn.temas = ts;
    if (eq.length) sn.eq = eq;
    return sn;
  }
  /** Detalle PROVISIONAL (v3.1) de una llegada, con lo que dijo la señal: sus pendientes como pastillas, el color de su
   *  elemento y su ficha (de «Faltan por llegar»). La lista completa lo confirma o lo reemplaza en segundos. */
  function detalleProvisional(sn, ficha) {
    var d = { elemento: sn && tiene(ELEMENTOS, sn.e) ? sn.e : null, plan: '', saldo: null, ficha: ficha && RE_FICHA.test(String(ficha)) ? String(ficha) : null,
      insignias: [], pendientes: (sn && sn.temas) || [], avisos: [], provisional: true };
    if (sn && sn.eq) d.equipo = sn.eq.map(function (x) { return { tipo: x.tipo, icono: x.icono, tema: x.tema, urgencia: x.urgencia, color: 'equipo' }; });
    return d;
  }
  /** «Por resolver» con los renglones provisionales (v3.1): uno por llegada de la señal que trae pendiente (o lo callado del
   *  equipo) mientras la lista no trae su detalle. Si la lista ya la trae SIN detalle (lectura ligera), su tarjeta toma el
   *  detalle provisional; si la trae CON detalle, manda la lista (nunca dos renglones de la misma). */
  function conProvisionales(ts, provs) {
    var out = (ts || []).slice(), pos = {};
    out.forEach(function (t, i) { pos[t.id] = i; });
    (provs || []).forEach(function (p) {
      if (!p || !p.id || !p.detalle) return;
      var i = pos[p.id], base = i != null ? out[i] : p, o = {}, k;
      if (i != null && base.detalle) return;
      for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) o[k] = base[k];
      o.detalle = p.detalle; o.provisional = true; o.prioridad = prioridadDe(p.detalle);
      if (i != null) out[i] = o; else { pos[p.id] = out.length; out.push(o); }
    });
    return out;
  }
  /** ¿Se sabe qué traía? No si su detalle no ha llegado (primera carga con más de 25, cálculo que falló) o vino vacío. */
  function sinDetalle(t) { return !t.detalle || !!t.detalle.sinDetalle; }
  /** Urgencia de una llegada para «Por resolver» (la de su pendiente más urgente). */
  function urgenciaDe(t) {
    var ps = (t.detalle && t.detalle.pendientes) || [], u = 99;
    for (var i = 0; i < ps.length; i++) u = Math.min(u, temaDe(ps[i]).urgencia);
    return u;
  }
  /** Fin de su clase (ms). El servidor lo manda (`clase.fin`); uno viejo no: inicio + 60 min, como `finDe` del servidor. */
  function finClase(c) {
    var f = Date.parse((c && c.fin) || '');
    if (Number.isFinite(f)) return f;
    var i = Date.parse((c && c.inicio) || '');
    return Number.isFinite(i) ? i + 60 * 60000 : NaN;
  }
  /** ¿Trae tema para la lista? Un pendiente accionable, un detalle que no se pudo armar («Sin detalle / revisar su ficha») o
   *  un marketplace SIN confirmar su check-in en su plataforma (Olmo 24-nov; del 23-nov solo iba en el recuadro). 🌱 primera
   *  clase y los avisos de renovar (🔚 ⏳) NO: solo van en su recuadro y en Slack (decisión pendiente de Olmo, docs/MOSTRADOR.md P3). */
  function conTema(t) { return !!t.detalle && (t.prioridad === 1 || !!t.detalle.sinDetalle || porMarcarMuestra(t) || porConfirmarMarket(t)); }
  /** Olmo 23-nov: la de PRIMERA clase es pendiente hasta que recepción marque «Compró», «No compró» o «Lo piensa». Olmo 4-dic:
   *  también la del aviso de cobro (💳, `detalle.agendo`: en su muestra «Reservó otra clase» y hoy vino sin plan activo); y
   *  mientras su submenú de «No compró» esté abierto en ESTA pantalla, aunque otra compu ya la haya marcado. */
  /* Olmo 9-dic: el servidor dice si es «🌱 primera clase · Diagnóstico web» (llegó por primerpaso.herazenter.com). */
  function textoPrimera(det) {
    var x = (det.insignias || []).filter(function (y) { return y && y.tipo === 'primera'; })[0];
    return x && typeof x.texto === 'string' && /^🌱 primera clase( · Diagnóstico web)?$/.test(x.texto) ? x.texto : '🌱 primera clase';
  }
  function esPrimera(t) { return !!(t && t.detalle && (t.detalle.insignias || []).some(function (x) { return x && x.tipo === 'primera'; })); }
  function esAgendo(t) { return !!(t && !t.market && t.detalle && !t.detalle.market && t.detalle.agendo); }
  function esMuestra(t) { return esPrimera(t) || esAgendo(t); }
  function porMarcarMuestra(t) { return esMuestra(t) && !t.market && (!resultadoMuestra(t) || !!editandoMuestra[t.id] || submenuAbierto(t)); }
  var MUESTRA = { compro: 'Compró', 'no-compro': 'No compró', 'lo-piensa': 'Lo piensa', agendo: 'Reservó otra clase' };
  // Olmo 4-dic: por qué no compró (UNA, obligatoria para Guardar; claves estables que lee OS.hera). «Otra» pide nota.
  var RAZONES = [['precio', 'Precio'], ['horarios', 'Horarios no le acomodan'], ['consulta', 'Lo consulta (pareja/agenda)'], ['lejos', 'Le queda lejos'],
    ['no-convencio', 'No le convenció la clase'], ['otro-lugar', 'Ya va a otro lugar'], ['salud', 'Salud o lesión'], ['otra', 'Otra']];
  var RAZON_TXT = {};
  RAZONES.forEach(function (x) { RAZON_TXT[x[0]] = x[1]; });
  var TOPE_NOTA = 200;
  // id → { r, ms, razon, nota, descartada, proxima } de lo marcado en ESTA pantalla: gana a un «sin marca» atrasado (otra
  // instancia) o a una marca más vieja; una marca más nueva de la otra compu gana a la local. `editando` = ids con los botones
  // abiertos otra vez (corregir). Olmo 4-dic: `submenuMuestra` = id → { razon, nota, foco, ini, fin } del submenú de «No
  // compró» abierto: vive aquí (no en el DOM) porque la lista se repinta entera en cada sondeo; `notasVivas` = id → su
  // textarea del último pintado (para devolverle el foco y el cursor).
  var muestrasLocales = {}, editandoMuestra = {}, submenuMuestra = {}, notasVivas = {};
  function submenuAbierto(t) { return !!t && tiene(submenuMuestra, t.id); }
  // Revisión 4-dic: el envío de la marca de cada tarjeta (id → { cual, enCurso, texto, bloqueado }; `cual` = el botón:
  // compro | lo-piensa | agendo | guardar | descartar). «Guardando…» y el error vivían solo en el nodo del botón: el
  // repintado (cada sondeo) rearmaba los botones activos con su texto normal —se podía mandar dos veces— y el error de
  // una respuesta lenta se escribía en un nodo que ya no estaba en la página.
  var envioMuestra = {};
  function enviandoMuestra(id) { return tiene(envioMuestra, id) && !!envioMuestra[id].enCurso; }
  /** Aplica a un botón recién pintado el estado del envío de su tarjeta: todos quietos mientras viaja; el suyo, con su texto. */
  function conEnvio(b, id, cual) {
    if (!tiene(envioMuestra, id)) return b;
    var e = envioMuestra[id];
    if (e.enCurso) b.disabled = true;
    if (e.cual === cual) { b.textContent = e.texto; if (e.bloqueado) b.disabled = true; }
    return b;
  }
  /** La marca que manda (la local si es más nueva que la del servidor): { r, razon, nota, descartada, proxima } o null.
   *  `proxima` undefined = no se sabe (servidor viejo); null = 'agendo' sin su reserva en Wix. */
  function infoMuestra(t) {
    if (!t) return null;
    var l = tiene(muestrasLocales, t.id) ? muestrasLocales[t.id] : null, srv = tiene(MUESTRA, t.muestra) ? t.muestra : null;
    var en = Date.parse(t.muestraEn || '');
    if (l && (!srv || !isFinite(en) || en <= l.ms)) {
      if (!tiene(MUESTRA, l.r)) return null;
      // Revisión 2 (4-dic): la MISMA marca y el servidor ya encontró su reserva (la vuelve a buscar): gana su fecha.
      if (l.r === 'agendo' && srv === 'agendo' && en === l.ms && typeof t.muestraProxima === 'string') {
        return { r: l.r, ms: l.ms, razon: l.razon, nota: l.nota, descartada: l.descartada, proxima: t.muestraProxima };
      }
      return l;
    }
    if (!srv) return null;
    return { r: srv, razon: typeof t.muestraRazon === 'string' ? t.muestraRazon : null, nota: typeof t.muestraNota === 'string' ? t.muestraNota : '',
      descartada: t.muestraDescartada === true, proxima: t.muestraProxima };
  }
  function resultadoMuestra(t) { var i = infoMuestra(t); return i ? i.r : null; }
  /** «vie 12-dic» (día de la semana y fecha en hora de México). */
  var DIAS_SEM = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'], MESES_C = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function fechaSemana(ms) {
    if (!isFinite(ms)) return '';
    var p = diaDe(ms).split('-'), y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    if (!y || !m || !d) return '';
    return DIAS_SEM[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] + ' ' + d + '-' + MESES_C[m - 1];
  }
  /** Texto del chip ya marcada (Olmo 4-dic): «No compró (Precio)», «Descartada», «Reservó otra clase · vie 12-dic» (o «· ⚠ no
   *  veo su reserva en Wix»: recepción debe agendarla). */
  function textoChipMuestra(t) {
    var i = infoMuestra(t);
    if (!i) return '';
    if (i.r === 'no-compro' && i.descartada) return 'Descartada';
    if (i.r === 'no-compro' && i.razon && tiene(RAZON_TXT, i.razon)) return 'No compró (' + RAZON_TXT[i.razon] + ')';
    if (i.r === 'agendo') {
      var f = typeof i.proxima === 'string' ? fechaSemana(Date.parse(i.proxima)) : '';
      return MUESTRA.agendo + (f ? ' · ' + f : i.proxima === null ? ' · ⚠ no veo su reserva en Wix' : '');
    }
    return MUESTRA[i.r];
  }
  /** Revisión 2 (4-dic): el marcadoEn (ISO) de la marca que manda ahora ('' = sin marca). Viaja como `antes` al guardar
   *  desde el submenú: si la otra compu la marcó mientras tanto, el servidor no la pisa sin avisar (409 ya-marcada). */
  function marcaEn(t) {
    var l = tiene(muestrasLocales, t.id) ? muestrasLocales[t.id] : null, srv = tiene(MUESTRA, t.muestra) ? t.muestra : null, en = Date.parse(t.muestraEn || '');
    if (l && (!srv || !isFinite(en) || en <= l.ms)) return isFinite(l.ms) ? new Date(l.ms).toISOString() : '';
    return srv && typeof t.muestraEn === 'string' ? t.muestraEn : '';
  }
  /** ¿Se puede guardar el «No compró»? Con razón, y con «Otra», con nota. */
  function listoNoCompro(sub) { return !!(sub && sub.razon && (sub.razon !== 'otra' || String(sub.nota || '').trim())); }
  /** Abre el submenú de «No compró» sin guardar nada. Al corregir (✎) trae la razón y la nota anteriores. */
  function abrirNoCompro(t) {
    if (!tiene(submenuMuestra, t.id)) {
      var i = infoMuestra(t), antes = i && i.r === 'no-compro';
      // `antes` = la marca que veía al abrirlo; `otra` = la marca de la otra compu de la que ya se avisó ({ en, r }).
      submenuMuestra[t.id] = { razon: antes && i.razon && tiene(RAZON_TXT, i.razon) ? i.razon : null, nota: antes ? String(i.nota || '').slice(0, TOPE_NOTA) : '', foco: false, ini: 0, fin: 0,
        antes: marcaEn(t), otra: null, tecleo: 0, componiendo: 0 };
    }
    if (alEditarMuestra) alEditarMuestra();
  }
  function cerrarNoCompro(id) { delete submenuMuestra[id]; delete notasVivas[id]; if (!enviandoMuestra(id)) delete envioMuestra[id]; }
  /** Antes de repintar: lo escrito, el foco y el cursor de la nota que se está escribiendo (el repintado tira los nodos). */
  function guardarFocoNota(doc) {
    var a = doc && doc.activeElement, id = a && a.notaId, k;
    for (k in submenuMuestra) if (tiene(submenuMuestra, k)) submenuMuestra[k].foco = false;
    if (!id || !tiene(submenuMuestra, id)) return;
    var sub = submenuMuestra[id];
    if (typeof a.value === 'string') sub.nota = a.value.slice(0, TOPE_NOTA);
    sub.foco = true;
    sub.ini = typeof a.selectionStart === 'number' ? a.selectionStart : sub.nota.length;
    sub.fin = typeof a.selectionEnd === 'number' ? a.selectionEnd : sub.ini;
  }
  function notaConFoco() { for (var id in submenuMuestra) if (tiene(submenuMuestra, id) && submenuMuestra[id].foco && notasVivas[id]) return true; return false; }
  /** Después de repintar: le devuelve el foco y el cursor a la nota que lo tenía (si sigue en la lista). */
  var restaurandoNota = false;   // revisión 4 (5-dic): el foco que devuelve el repintado no es tecleo de recepción
  function restaurarFocoNota() {
    for (var id in submenuMuestra) {
      if (!tiene(submenuMuestra, id) || !submenuMuestra[id].foco || !notasVivas[id]) continue;
      var ta = notasVivas[id], sub = submenuMuestra[id], n = String(ta.value || '').length;
      try {
        restaurandoNota = true;
        if (ta.focus) ta.focus({ preventScroll: true });
        restaurandoNota = false;
        if (ta.setSelectionRange) ta.setSelectionRange(Math.min(sub.ini, n), Math.min(sub.fin, n));
      } catch (_) { /* un navegador viejo sin selección: queda el foco */ }
      restaurandoNota = false;
    }
  }
  // Revisión 2 (4-dic): mientras recepción ESCRIBE la nota (tecleó hace < 30 s, o compone un acento con tecla muerta «´» +
  // «e»), los repintados de fondo (cada 15 s, cada sondeo, la lectura fresca tras la señal) NO tocan la lista: el textarea
  // es el mismo nodo, así no se cierra el teclado del iPhone, no se rompe la «é» ni se pierde el Cmd+Z. Lo que hace
  // recepción (elegir razón, Guardar, Cancelar…) sí repinta (`forzar`). Quieta 30 s con el foco en la nota, se repinta
  // como antes (rearma el nodo y le devuelve el foco y el cursor): una nota olvidada no congela la lista para siempre.
  // Revisión 4 (5-dic): la composición también tiene tope: `componiendo` = cuándo empezó (0 = no compone). Una tecla muerta
  // que nunca termina (la interrumpieron; Gboard a media palabra) congela como mucho 30 s, no toda la mañana.
  var CONGELA_MS = 30000;
  /** → el id de la tarjeta cuya nota se está escribiendo, o null. */
  function notaEnUso(doc) {
    var a = doc && doc.activeElement, id = a && a.notaId;
    if (!id || !tiene(submenuMuestra, id) || notasVivas[id] !== a) return null;
    var sub = submenuMuestra[id];
    return Date.now() - Math.max(sub.tecleo || 0, sub.componiendo || 0) < CONGELA_MS ? id : null;
  }
  // Revisión 2 (4-dic), accesibilidad: el repintado tira los botones; el que tenía el foco del teclado (razón, «Compró»,
  // Guardar, ✎…) se busca por su clave (id de tarjeta | cuál) en el pintado nuevo y recupera el foco. Si ya no está (se
  // guardó y la tarjeta pasó a chip), el foco va a otro control de la MISMA tarjeta (su ✎); no se cae al <body>.
  var focables = {};
  function focable(n, id, cual) { n.focoClave = String(id) + '|' + cual; focables[n.focoClave] = n; return n; }
  function claveFoco(doc) { var a = doc && doc.activeElement; return a && a.focoClave ? String(a.focoClave) : null; }
  // Revisión 3 (4-dic): a dónde va el foco si su botón ya no está. «Cancelar» del submenú vuelve a «No compró» (de donde
  // vino) o, si era una corrección (✎), a su ✎; nunca cae en «Compró», que guarda con una sola pulsación.
  var FOCO_ALTERNO = { cancelar: ['m:no-compro', 'chip'], guardar: ['chip'], descartar: ['chip'] };
  function restaurarFoco(k) {
    if (!k) return;
    var n = tiene(focables, k) ? focables[k] : null, p = k.split('|')[0] + '|', j, alt = FOCO_ALTERNO[k.slice(p.length)] || [];
    for (j = 0; !n && j < alt.length; j++) if (tiene(focables, p + alt[j])) n = focables[p + alt[j]];
    if (!n && tiene(focables, p + 'chip')) n = focables[p + 'chip'];
    if (!n) for (j in focables) if (tiene(focables, j) && j.indexOf(p) === 0) { n = focables[j]; break; }
    if (!n || !n.focus) return;
    try { n.focus({ preventScroll: true }); } catch (_) { /* sin foco: nada que hacer */ }
  }
  var alMarcarMuestra = null, alEditarMuestra = null;          // la página los fija: guardar en el servidor y repintar
  // ---- Olmo 24-nov: marketplace (Fitpass, TotalPass, Wellhub) = pendiente hasta «✓ Ya hice su check-in en <su app>» ----
  // Como la 🌱: lo marcado en ESTA pantalla (id → { ok, ms }) gana a un «sin tocar» o a una marca más vieja del servidor; una
  // más nueva de la otra compu gana a la local. `editandoMarket` = ids con los botones abiertos otra vez (deshacer/corregir).
  // A diferencia de los demás temas, sin confirmar NO se va a los 45 min del fin de su clase: sigue en «Se van yendo».
  var marketLocales = {}, editandoMarket = {}, alMarcarMarket = null, alEditarMarket = null;
  function esMarket(t) { return !!(t && t.detalle && (t.market || t.detalle.market)); }
  /** Su marca: el contacto compartido se llama «Fitpass»; el TotalPass con contacto propio la trae en el plan de su detalle. */
  function marcaMarket(t) { var d = (t && t.detalle) || {}; return String((d.market && d.plan) || (t && t.nombre) || 'Marketplace'); }
  /** «en Fitpass» / «en TotalPass» / «en Wellhub» (Gympass = Wellhub); otra, «en su app». */
  function dondeMarket(t) {
    var m = marcaMarket(t);
    return /fitpass/i.test(m) ? 'en Fitpass' : /totalpass/i.test(m) ? 'en TotalPass' : /wellhub|gympass/i.test(m) ? 'en Wellhub' : 'en su app';
  }
  function marketHecho(t) {
    if (!t) return false;
    var l = tiene(marketLocales, t.id) ? marketLocales[t.id] : null, srv = typeof t.marketOk === 'boolean' ? t.marketOk : null;
    var en = Date.parse(t.marketOkEn || '');
    return (l && (srv === null || !isFinite(en) || en <= l.ms) ? l.ok : srv) === true;
  }
  /** Cuándo se confirmó (ms): la marca local si es la que manda, si no la del servidor; NaN si no se sabe. */
  function marketHechoEn(t) {
    var l = tiene(marketLocales, t.id) ? marketLocales[t.id] : null, en = Date.parse(t.marketOkEn || '');
    return l && (typeof t.marketOk !== 'boolean' || !isFinite(en) || en <= l.ms) ? l.ms : en;
  }
  function porConfirmarMarket(t) { return esMarket(t) && (!marketHecho(t) || !!editandoMarket[t.id]); }
  /** Ya confirmada (y sin editar): chip en el subtítulo de su clase, como la 🌱 marcada. */
  function chipMarket(t) { return esMarket(t) && !porConfirmarMarket(t); }
  /** Botones del renglón: (Fitpass) su liga a admin2.fitpass.com, «✓ Ya hice su check-in en Fitpass» y, al corregir, «Aún no». */
  function botonesMarket(doc, t) {
    var g = el(doc, 'div', 'f-muestra f-market');
    if (dondeMarket(t) === 'en Fitpass') {
      var a = el(doc, 'a', 'b-muestra m-fitpass', 'Check-in en Fitpass ↗');
      a.href = FITPASS_ASISTENCIAS; a.target = '_blank'; a.rel = 'noopener noreferrer';
      g.appendChild(a);
    }
    var b = focable(el(doc, 'button', 'b-muestra m-compro', '✓ Ya hice su check-in ' + dondeMarket(t)), t.id, 'mk:si');
    b.type = 'button'; b.setAttribute('title', 'Ya quedó registrada su visita ' + dondeMarket(t) + ': sale de «Por resolver»');
    if (b.addEventListener) b.addEventListener('click', function () { if (alMarcarMarket) alMarcarMarket(t.id, true, b); });
    g.appendChild(b);
    if (editandoMarket[t.id]) {
      var n = focable(el(doc, 'button', 'b-muestra m-no-compro', 'Aún no'), t.id, 'mk:no');
      n.type = 'button'; n.setAttribute('title', 'Deshacer: todavía no se hizo su check-in ' + dondeMarket(t) + ' (sigue pendiente)');
      if (n.addEventListener) n.addEventListener('click', function () { if (alMarcarMarket) alMarcarMarket(t.id, false, n); });
      g.appendChild(n);
    }
    return g;
  }
  /** La lista de «Por resolver» (Olmo 21-nov: «si no tienen pendientes no es necesario que se queden en el listado, y que
   *  haya un separador…»): SOLO quien trae tema, en dos bloques.
   *  - `van`: su clase no ha terminado (por empezar o en curso), la más nueva arriba;
   *  - `yendo`: su clase terminó hace ≤ 45 min (alcanzarla en la puerta), la que acaba de terminar arriba;
   *  - `fuera`: con tema pero su clase terminó hace más de 45 min (ya no sale; queda en el resumen de Slack);
   *  - `sinDetalle`: llegadas cuyo detalle no ha llegado (no se sabe si traen tema); `conTema` y `total` para el contador. */
  /** 🌱 primera clase y 🎂 cumple de quien NO trae tema (Ideas v3): un chip en el subtítulo de su clase, sin renglón. */
  function chipsDe(t) {
    var ins = (t.detalle && t.detalle.insignias) || [], out = [];
    if (ins.some(function (x) { return x && x.tipo === 'primera'; }) && !porMarcarMuestra(t)) out.push('🌱');
    else if (esAgendo(t) && !porMarcarMuestra(t)) out.push('💳');   // Olmo 4-dic: el aviso de cobro ya marcado
    if (ins.some(function (x) { return x && x.tipo === 'cumple'; })) out.push('🎂');
    return out;
  }
  function bloques(ts, ahoraMs) {
    var ahora = ahoraMs || Date.now(), van = [], yendo = [], market = [], fuera = 0, sd = 0, ct = 0, chipsVan = [], chipsYendo = [], chipsMarket = [];
    (ts || []).forEach(function (t) {
      if (!t.detalle) { sd++; return; }
      var f = finClase(t.clase), aVan = !Number.isFinite(f) || ahora < f, aYendo = !aVan && ahora - f <= YENDO_MS;
      if (!conTema(t)) {
        if (chipsDe(t).length || equipoDe(t).length || chipMarket(t)) {
          if (aVan) chipsVan.push(t); else if (aYendo) chipsYendo.push(t);
          // Revisión 2: confirmada ya fuera de «Se van yendo» (lo normal: se confirma tarde), su chip ✎ se queda 45 min en el
          // bloque del marketplace: un toque equivocado se puede deshacer. Después se va (no se llena el bloque todo el día).
          else if (chipMarket(t) && ahora - marketHechoEn(t) <= YENDO_MS) chipsMarket.push(t);
        }
        return;
      }
      ct++;
      if (aVan) van.push(t);
      else if (aYendo) yendo.push(t);
      else if (porConfirmarMarket(t)) market.push(t);   // Olmo 24-nov: el marketplace sin confirmar no se va (bloque aparte, revisión 1)
      else if (submenuAbierto(t)) yendo.push(t);        // Olmo 4-dic: con el «No compró» a medio escribir no se va de «Por resolver»
      else fuera++;
    });
    var porHora = function (a, b) { return String(b.hora || '').localeCompare(String(a.hora || '')); };
    van.sort(porHora);
    // Por fin de su clase y, si dos clases terminan juntas (Reformer y Mat), por clase: sus renglones no se intercalan y el
    // encabezado «Terminó…» sale una vez por clase.
    var claseDe = function (t) { return String((t.clase && (t.clase.id || t.clase.inicio)) || ''); };
    var porFin = function (a, b) { return finClase(b.clase) - finClase(a.clase) || claseDe(a).localeCompare(claseDe(b)) || porHora(a, b); };
    yendo.sort(porFin); market.sort(porFin);
    return { van: van, yendo: yendo, market: market, fuera: fuera, sinDetalle: sd, conTema: ct, total: (ts || []).length, chipsVan: chipsVan, chipsYendo: chipsYendo, chipsMarket: chipsMarket };
  }
  var claveClase = function (c) { return String((c && (c.id || c.inicio)) || ''); };
  /** Grupos por clase (Olmo 21-nov: «que el nombre de la clase sea una subcategoría, para ver todos juntos por tipo de
   *  clase»): { clase, filas, chips }. En «Van llegando», por hora de la clase (la que empieza antes arriba); en «Se van
   *  yendo», la que acaba de terminar arriba. Dentro, el orden de siempre (la llegada más nueva arriba). */
  function agrupar(filas, chips, yendo, porLlegar) {
    var g = {}, orden = [];
    var de = function (t) { var k = claveClase(t.clase); if (!g[k]) { g[k] = { clase: t.clase || {}, filas: [], chips: [], faltan: [] }; orden.push(g[k]); } return g[k]; };
    (filas || []).forEach(function (t) { de(t).filas.push(t); });
    (chips || []).forEach(function (t) { de(t).chips.push(t); });
    (porLlegar || []).forEach(function (x) { de(x).faltan = x.faltan; });
    var ini = function (x) { var v = Date.parse(x.clase.inicio || ''); return Number.isFinite(v) ? v : 0; };
    orden.sort(yendo ? function (a, b) { return finClase(b.clase) - finClase(a.clase) || claveClase(a.clase).localeCompare(claveClase(b.clase)); }
      : function (a, b) { return ini(a) - ini(b) || claveClase(a.clase).localeCompare(claveClase(b.clase)); });
    return orden;
  }
  /** «2 con tema · 5/7 llegaron» (llegaron / reservadas, con invitadas; el cupo no viene en las reservas de Wix). */
  function cuentaGrupo(g, resumen) {
    var r = null;
    (resumen || []).forEach(function (x) { if (x && x.id === (g.clase && g.clase.id)) r = x; });
    var partes = [];
    if (g.filas.length) partes.push(g.filas.length + ' con tema');
    if (g.faltan && g.faltan.length) partes.push(g.faltan.length + ' por llegar con tema');
    if (r && Number(r.lugares) > 0) partes.push((Number(r.llegaron) || 0) + '/' + Number(r.lugares) + ' llegaron');
    return partes.join(' · ');
  }
  /** Aviso de la tablet (Ideas v3): con clases en horario, si lleva más de 20 min sin pedir datos (apagada, sin internet o en
   *  otra pantalla), nadie está haciendo check-in en ella. Sin latido (nunca se escribió) no se dice nada. */
  function avisoTablet(tablet, ahoraMs, activo) {
    var v = Date.parse((tablet && tablet.visto) || '');
    if (!activo || !Number.isFinite(v) || ahoraMs - v <= LATIDO_VIEJO_MS) return '';
    // De otro día lo dice (revisión 21-nov: «desde las 9:00 pm» podía ser de ayer).
    var d = diaDe(v), hoy = diaDe(ahoraMs), ayer = diaDe(ahoraMs - 864e5), cuando = hora(new Date(v).toISOString());
    var desde = d === hoy ? 'desde las ' + cuando : d === ayer ? 'desde ayer a las ' + cuando : 'desde el ' + fechaCorta(v) + ' a las ' + cuando;
    return '⚠ La tablet no ha pedido datos ' + desde + ': revisa que esté prendida, con internet y en el kiosco.';
  }
  function diaDe(ms) { try { return new Date(ms).toLocaleDateString('en-CA', { timeZone: ZONA }); } catch (_) { return new Date(ms).toISOString().slice(0, 10); } }
  function fechaCorta(ms) { try { return new Date(ms).toLocaleDateString('es-MX', { timeZone: ZONA, day: 'numeric', month: 'short' }).replace('.', ''); } catch (_) { return diaDe(ms); } }
  /** Las entradas válidas de la señal (v3), o null si no trae lista (servidor o documento viejo). Las retiradas siempre; las
   *  demás solo si son de los últimos 3 min (al volver la conexión no se anuncia lo de hace rato). */
  function entradasSenal(ll, ahoraMs) {
    if (!Array.isArray(ll)) return null;
    var out = [];
    ll.slice(-8).forEach(function (e) {
      if (!e || !RE_ID_SENAL.test(String(e.id || ''))) return;
      var ts = Date.parse(e.ts || '');
      if (!Number.isFinite(ts)) return;
      var o = { id: String(e.id), ts: new Date(ts).toISOString(), x: e.x === 1, f: e.x === 1 && e.f === 1, p: e.p === 1,
        e: tiene(ELEMENTOS, e.e) ? e.e : '', c: typeof e.c === 'string' ? e.c : '', m: typeof e.m === 'string' && /^[A-Za-zÁÉÍÓÚáéíóúñÑ ]{2,20}$/.test(e.m) ? e.m : '' };
      var t = codigosDe(e.t), q = codigosDe(e.q);               // v3.1: códigos de sus pendientes y de lo callado (equipo)
      if (t.length) o.t = t;
      if (q.length) o.q = q;
      if (!o.x && e.ok === 1) o.ok = true;                      // latencia: un reintento que Wix ya aceptó (no se calla)
      var k = cronoDe(e.k);                                     // cronómetro (solo números)
      if (k) o.k = k;
      if (typeof e.i === 'string' && /^[0-9a-f]{4}$/.test(e.i)) o.i = e.i;
      if (o.x || ahoraMs - ts <= RECUADRO_RECIENTE_MS) out.push(o);
    });
    return out;
  }
  /** Una llegada de la señal como tarjeta para su recuadro: nombre, iniciales y clase salen de «Faltan por llegar» (la
   *  señal no lleva nombres); el Fitpass, de su marca y su clase. null si no se encuentra (llegará por «llegadas»). */
  function deSenal(e, est, cat, dir) {
    var ps = (est && est.proximas) || [], i, j;
    for (i = 0; i < ps.length; i++) {
      var p = ps[i], cl = { id: p.id, disciplina: p.disciplina, inicio: p.inicio, fin: p.fin, coach: p.coach, servicio: p.servicio, servicioNombre: p.servicioNombre };
      if (e.m) { if (e.c && p.id === e.c) return { id: e.id, nombre: e.m, iniciales: '🎟️', market: true, origen: 'tablet', hora: e.ts, clase: cl, senal: { p: 0 } }; continue; }
      var fs = Array.isArray(p.faltan) ? p.faltan : [];
      for (j = 0; j < fs.length; j++) if (fs[j] && fs[j].id === e.id) {
        var t = { id: e.id, nombre: String(fs[j].nombre || 'Alumna'), iniciales: String(fs[j].iniciales || '?'), origen: 'tablet', hora: e.ts, clase: cl,
          lugares: fs[j].lugares, senal: senalDe(e, cat) };
        if (fs[j].ficha && RE_FICHA.test(String(fs[j].ficha))) t.ficha = String(fs[j].ficha);   // para la liga de su renglón provisional
        return t;
      }
    }
    // Latencia (21-nov noche): ya no está en «Faltan por llegar» (Bookings ya la quitó, o la marcan otra vez tras quitarla),
    // pero la pantalla la vio hoy: su nombre sale del directorio (lo que ya se vio en «Faltan por llegar» y en la lista).
    var d = !e.m && dir && Object.prototype.hasOwnProperty.call(dir, e.id) ? dir[e.id] : null;
    if (d) {
      var u = { id: e.id, nombre: d.nombre, iniciales: d.iniciales, origen: 'tablet', hora: e.ts, clase: d.clase, lugares: d.lugares, senal: senalDe(e, cat) };
      if (d.ficha) u.ficha = d.ficha;
      return u;
    }
    return null;
  }
  /** Directorio del día para `deSenal`: id → nombre, iniciales, clase (y ficha) de «Faltan por llegar» y de la lista. Lo
   *  nuevo pisa lo viejo; cambia de día → empieza vacío. Solo vive en la memoria de la página (como `estado`). */
  function alDirectorio(dir, est) {
    var out = dir && dir.dia === (est && est.dia) ? dir : { dia: est && est.dia, ids: {} }, n = 0, k;
    for (k in out.ids) if (Object.prototype.hasOwnProperty.call(out.ids, k)) n++;
    if (n > 600) out = { dia: out.dia, ids: {} };                // tope (un día normal trae ≈ 200)
    var pon = function (id, nombre, iniciales, clase, lugares, ficha) {
      if (!id || !RE_ID_SENAL.test(String(id)) || !nombre) return;
      var o = { nombre: String(nombre), iniciales: String(iniciales || '?'), clase: clase || null };
      if (lugares) o.lugares = lugares;
      if (ficha && RE_FICHA.test(String(ficha))) o.ficha = String(ficha);
      out.ids[id] = o;
    };
    ((est && est.tarjetas) || []).forEach(function (t) { if (!t.provisional && !(t.detalle && t.detalle.market)) pon(t.id, t.nombre, t.iniciales, t.clase, t.lugares, t.detalle && t.detalle.ficha); });
    ((est && est.proximas) || []).forEach(function (p) {
      var cl = { id: p.id, disciplina: p.disciplina, inicio: p.inicio, fin: p.fin, coach: p.coach, servicio: p.servicio, servicioNombre: p.servicioNombre };
      [].concat(Array.isArray(p.faltan) ? p.faltan : [], Array.isArray(p.yaLlegaron) ? p.yaLlegaron : []).forEach(function (f) { if (f && !f.market) pon(f.id, f.nombre, f.iniciales, cl, f.lugares, f.ficha); });
    });
    return out;
  }

  // ------------------------------------------------------------------ cronómetro (?medir=1; latencia, Olmo 21-nov noche)
  /** [tq, te, tr, ts, n, fr, ca] de la señal (M.cronoSenal en el servidor), validado; null si no sirve. */
  function cronoDe(k) {
    if (!Array.isArray(k) || k.length < 7) return null;
    var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : null; };
    var o = { tq: num(k[0]), te: num(k[1]), tr: num(k[2]), ts: num(k[3]), n: num(k[4]), fr: k[5] === 1, ca: k[6] === 1 };
    return o.tr == null || o.ts == null ? null : o;
  }
  /** Una muestra del reloj del servidor como NTP: `srv` = [llegó, salió] (ms del servidor), envío y recibo con el reloj de esta
   *  compu. off = cuánto hay que sumarle a Date.now() para tener la hora del servidor; rtt = ida y vuelta sin el proceso. */
  function muestraReloj(envio, recibo, srv) {
    if (!Array.isArray(srv) || srv.length !== 2 || typeof srv[0] !== 'number' || typeof srv[1] !== 'number' || !isFinite(srv[0]) || !isFinite(srv[1])) return null;
    var rtt = (recibo - envio) - (srv[1] - srv[0]), off = ((srv[0] - envio) + (srv[1] - recibo)) / 2;
    return rtt > -100 && isFinite(off) ? { off: off, rtt: Math.max(0, rtt) } : null;
  }
  /** Se queda con la muestra de menor ida y vuelta (la más exacta); la renueva si tiene más de 10 min. */
  function mejorReloj(prev, m, ahoraLocal) {
    if (!m) return prev;
    if (!prev || m.rtt <= prev.rtt || ahoraLocal - prev.t > 10 * 60000) return { off: m.off, rtt: m.rtt, t: ahoraLocal };
    return prev;
  }
  /** Tramos (ms) de una llegada: toque→servidor (cola de la tablet + red + arranque en frío), servidor→señal (secretos,
   *  candado y lectura), señal→pantalla (escritura, espera del sondeo, lectura y pintado) y total. `tP` = hora del servidor
   *  en que la pantalla pintó el recuadro. Sin cronómetro (llegó por la lista): solo desde su marca (`desde`). */
  function tramosMedicion(k, tP, desde) {
    if (!k) return { aServidor: null, aSenal: null, aPantalla: null, total: Number.isFinite(desde) ? tP - desde : null, sinCrono: true };
    return { aServidor: k.tq != null ? k.tr - k.tq : null, enCola: k.tq != null && k.te != null ? k.te - k.tq : null, aSenal: k.ts - k.tr,
      aPantalla: tP - k.ts, total: tP - (k.tq != null ? k.tq : k.tr), n: k.n, fria: k.fr, cache: k.ca };
  }
  function seg(ms) { return ms == null || !isFinite(ms) ? '—' : (ms / 1000).toFixed(1) + ' s'; }
  /** La fila de la franja y del texto que se copia (solo números; sin nombres ni ids). */
  function textoMedicion(m) {
    var t = m.tramos, extra = [];
    var base = 'toque→servidor ' + seg(t.aServidor) + ' · servidor→señal ' + seg(t.aSenal) + ' · señal→pantalla ' + seg(t.aPantalla) + ' · total ' + seg(t.total);
    extra.push(m.via === 'senal' ? 'por la señal' : 'por la lista');
    if (t.sinCrono) extra.push('sin cronómetro: total desde su marca');
    if (m.vistaSenal != null) extra.push('la señal se vio a los ' + seg(m.vistaSenal));
    if (t.enCola != null && t.enCola >= 500) extra.push('en cola ' + seg(t.enCola));
    if (t.n > 1) extra.push('intento ' + t.n);
    if (t.fria) extra.push('instancia fría');
    if (!t.sinCrono) extra.push(t.cache ? 'con caché' : 'sin caché');
    if (m.inst) extra.push('inst ' + m.inst);
    return (m.hora ? m.hora + ' · ' : '') + base + ' (' + extra.join(' · ') + ')';
  }
  /** Ids que se le piden al servidor para revisar (¿ya se cerró su pendiente en Wix?): las que se VEN en la lista (12 por
   *  bloque, máx. 24): con 10 o más en «Van llegando», las de «Se van yendo» también se revisan. El marketplace no (Wix no
   *  sabe si ya se validó su código). */
  function idsRevisar(b) {
    var ok = function (t) { return t.id && !t.provisional && !(t.detalle && t.detalle.market); };
    var vis = function (ts, yendo) { var v = visibles(ts, yendo); return ts.filter(function (t) { return v[t.id] && ok(t); }); };
    return vis(b.van, false).concat(vis(b.yendo, true)).map(function (t) { return t.id; });
  }
  /** Contador discreto («12 llegadas hoy · 3 con tema») y lo que dice la franja cuando está vacía. */
  function textosLista(b, total) {
    var n = Math.max(b.total, total || 0), partes = [];
    if (n) partes.push(n === 1 ? '1 llegada hoy' : n + ' llegadas hoy');
    if (n && b.conTema) partes.push(b.conTema + ' con tema');
    var hay = b.van.length + b.yendo.length + (b.market || []).length, vacio = '';
    if (b.sinDetalle && hay) partes.push('revisando ' + b.sinDetalle + ' sin detalle');   // sin renglones ya lo dice la franja
    if (!hay) vacio = !n ? 'Todavía no llega nadie hoy.' : b.sinDetalle ? 'Revisando ' + (b.sinDetalle === 1 ? '1 llegada' : b.sinDetalle + ' llegadas') + ' sin detalle…' : 'Nadie con pendiente ahora ✓';
    return { conteo: partes.join(' · '), vacio: vacio, ok: !!n && !b.sinDetalle };
  }

  /** Recuadro de una llegada de la tablet: «Clienta E.» grande, «hizo check-in · Reformer 7:30 am», su círculo y, si trae
   *  pendiente, una línea chica que manda a la franja (el detalle completo vive ahí). */
  function recuadroDe(t) {
    var ps = String((t && t.nombre) || '').trim().split(/\s+/).filter(Boolean), det = t && t.detalle, sn = (t && t.senal) || null;
    var extra = '', tipo = '', eq = det ? equipoDe(t) : ((sn && sn.eq) || []);
    // v3.1: dice CUÁL («trae pendiente: 💵 Sin canjear»), del detalle o de la señal (los mismos códigos que calculó el 🛎️).
    var cual = function (ps) { return ps && ps.length ? 'trae pendiente: ' + etiquetas(ps.map(temaDe)) : 'trae pendiente → ver en Por resolver'; };
    if (det && det.pendientes && det.pendientes.length) { extra = cual(det.pendientes); tipo = 'pendiente'; }
    else if (det && det.sinDetalle) { extra = 'sin detalle → ver en Por resolver'; tipo = 'pendiente'; }
    else if (!det && sn && sn.p) { extra = cual(sn.temas); tipo = 'pendiente'; }   // v3: lo dijo la señal
    else if (eq.length) { extra = textoEquipo(eq[0]); tipo = 'equipo'; }      // informativo: no se cobra
    else if (det && (det.insignias || []).some(function (x) { return x.tipo === 'primera'; })) { extra = textoPrimera(det); tipo = 'primera'; }
    else if (det && det.agendo) { extra = '💳 quedó en pagar su plan hoy'; tipo = 'primera'; }   // Olmo 4-dic
    else if (det && (det.insignias || []).some(function (x) { return x.tipo === 'cumple'; })) { extra = '🎂 cumple hoy'; tipo = 'cumple'; }
    else if ((det && det.market) || (!det && t && t.market)) { extra = dondeMarket(t) === 'en Fitpass' ? '🎟️ hacer su check-in en Fitpass' : '🎟️ registrar su visita ' + dondeMarket(t); tipo = 'market'; }   // revisión 3: la marca de su detalle (TotalPass con contacto propio), no su nombre
    var o = { id: t && t.id, nombre: ps[0] || 'Alumna', inicial: ps.length > 1 ? ps[1] : '',   // Olmo 23-nov: el primer apellido completo
      linea: 'hizo check-in · ' + claseCorta(t && t.clase), extra: extra, tipo: tipo, iniciales: (t && t.iniciales) || '?',
      elemento: det ? (tiene(ELEMENTOS, det.elemento) ? det.elemento : '') : (sn && tiene(ELEMENTOS, sn.e) ? sn.e : ''), market: !!(t && t.market) };
    if (sn) o.senal = sn;
    return o;
  }
  /** ¿Sale recuadro? Solo check-ins de la TABLET (los del panel no: no hay nadie en la tablet) y recientes (al volver la
   *  conexión no se anuncia lo de hace rato). `ahoraServidor` = la hora del servidor en esa respuesta. */
  function vaRecuadro(t, ahoraServidor) {
    if (!t || t.origen !== 'tablet') return false;
    var h = Date.parse(t.hora || ''), a = Date.parse(ahoraServidor || '');
    return !Number.isFinite(h) || !Number.isFinite(a) || a - h <= RECUADRO_RECIENTE_MS;
  }
  /** Pinta la pila de recuadros (los primeros 3; las demás «+N»). Cada uno se cierra al tocarlo (`alCerrar(id)`). */
  function haceCuanto(ms) { var s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? 'hace ' + s + ' s' : 'hace ' + Math.floor(s / 60) + ' min'; }
  /** Del check-in más nuevo arriba (Olmo 23-nov: «que se apilen por hora de check-in»); sin hora, como llegaron. */
  function ordenRecuadros(xs) {
    return xs.map(function (r, i) { var h = Date.parse(r.hora || ''); return { r: r, i: i, h: r.tipo === 'coach' ? Infinity : isFinite(h) ? h : -Infinity }; })   // sin hora, al final; el de la coach, arriba (no es una llegada: no va en el «+N»)
      .sort(function (a, b) { return (b.h === a.h ? 0 : b.h > a.h ? 1 : -1) || a.i - b.i; }).map(function (x) { return x.r; });
  }
  // «hace N s» con el reloj del servidor (la página lo estima; la compu puede ir adelantada): `relojRecuadros` lo fija la página.
  var relojRecuadros = function () { return Date.now(); }, horasRecuadro = [];
  function textoHoraRecuadro(ms) { return hora(new Date(ms).toISOString()) + ' · ' + haceCuanto(relojRecuadros() - ms); }
  /** Cada 5 s solo el texto «hace N s» (sin rehacer los recuadros: no se pierde un clic ni el foco). */
  function horasAlDia() { horasRecuadro.forEach(function (x) { x.span.textContent = textoHoraRecuadro(x.ms); }); }
  function pintarRecuadros(doc, lista, alCerrar) {
    var cont = doc.getElementById('recuadros');
    if (!cont) return;
    vaciar(cont);
    horasRecuadro = [];
    // Debajo de la barra (su altura cambia si los botones bajan a otra línea); a 900 px o menos el CSS lo manda abajo.
    var barra = doc.getElementById('barra');
    if (barra && typeof barra.getBoundingClientRect === 'function' && cont.style) {
      var abajo = barra.getBoundingClientRect().bottom;
      if (abajo > 0) cont.style.top = Math.round(abajo + 10) + 'px';
    }
    (lista || []).slice(0, RECUADROS_VISIBLES).forEach(function (r) {
      // Fitpass (Olmo 23-nov): el recuadro lleva un botón a admin2.fitpass.com (asistencias); un <a> no va dentro de un
      // <button>, así que ese recuadro es un <div> que se cierra al tocarlo (el botón abre la liga sin cerrarlo).
      var fit = r.market && esFitpass(r.nombre);
      var b = el(doc, fit ? 'div' : 'button', 'recuadro' + (r.tipo ? ' r-' + r.tipo : '') + (r.entra ? ' entra' : ''));
      if (fit) { b.setAttribute('role', 'button'); b.setAttribute('tabindex', '0'); } else b.type = 'button';
      b.setAttribute('title', 'Tocar para cerrar');
      var c = el(doc, 'span', 'circulo grande' + (r.market ? ' market' : r.elemento ? ' ' + r.elemento : ''), r.iniciales);
      c.setAttribute('aria-hidden', 'true');
      b.appendChild(c);
      var tx = el(doc, 'span', 'r-texto');
      var n = el(doc, 'span', 'r-nombre', r.nombre);
      if (r.inicial) n.appendChild(el(doc, 'span', 'r-inicial', ' ' + r.inicial));
      tx.appendChild(n);
      tx.appendChild(el(doc, 'span', 'r-linea', r.linea));
      var hr = Date.parse(r.hora || '');                         // Olmo 23-nov: su hora y hace cuánto, para hacer match con quien está en la tablet
      if (isFinite(hr)) { var sh = el(doc, 'span', 'r-hora', textoHoraRecuadro(hr)); tx.appendChild(sh); horasRecuadro.push({ span: sh, ms: hr }); }
      if (r.extra) tx.appendChild(el(doc, 'span', 'r-extra', r.extra));
      if (fit) {
        var fl = el(doc, 'a', 'r-boton', 'Check-in en Fitpass ↗');
        fl.href = FITPASS_ASISTENCIAS; fl.target = '_blank'; fl.rel = 'noopener noreferrer';
        if (fl.addEventListener) fl.addEventListener('click', function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); });
        tx.appendChild(fl);
      }
      b.appendChild(tx);
      if (alCerrar && b.addEventListener) b.addEventListener('click', function () { alCerrar(r.id); });
      cont.appendChild(b);
    });
    var mas = (lista || []).length - RECUADROS_VISIBLES;
    if (mas > 0) {
      var m = el(doc, 'button', 'recuadro-mas', '+' + mas + (mas === 1 ? ' llegada más' : ' llegadas más'));
      m.type = 'button';
      if (alCerrar && m.addEventListener) m.addEventListener('click', function () { alCerrar(null); });
      cont.appendChild(m);
    }
  }
  /** Pastilla en dos niveles: el tema arriba (en negritas) y la acción debajo, más chica (cabe en ~200 px a 1024). */
  /** v3: con destino, la pastilla ENTERA es un botón-liga a la vista donde se resuelve (abre otra pestaña), con el paso en
   *  chico («⋯ → Gestionar participantes → Canjear sesión»). Sin destino válido, como antes (sin liga). */
  function pastilla(doc, x, t) {
    var cls = 'pill ' + (tiene(COLORES, x.color) ? x.color : 'neutro'), liga = ligaDe(x, t), s;
    if (liga) { s = el(doc, 'a', cls + ' pill-boton'); s.href = liga; s.target = '_blank'; s.rel = 'noopener noreferrer'; }
    else s = el(doc, 'span', cls);
    s.appendChild(el(doc, 'span', 'pill-tema', (x.icono ? x.icono + ' ' : '') + x.tema));
    if (x.accion) s.appendChild(el(doc, 'span', 'pill-accion', x.accion));
    if (liga) s.appendChild(el(doc, 'span', 'pill-paso', DESTINOS[x.destino] + ' ↗'));
    var tt = x.texto ? (x.color === 'aviso' || x.color === 'primera' || x.color === 'cumple' ? '' : 'Al llegar: ') + String(x.texto) : '';
    if (liga) tt = (tt ? tt + ' · ' : '') + 'Abre en Wix' + (x.destino === 'nota' ? ' (Slack)' : '') + ': ' + DESTINOS[x.destino];
    if (tt) s.setAttribute('title', tt);
    return s;
  }
  /** Línea gris: plan y saldo primero (lo que se corta con «…» es lo de menos), luego ⭐ hito, 👋 regreso y años.
   *  Sin lo que ya va en pastilla (🌱 🎂 🔚 ⏳). */
  function metaDe(t) {
    var det = t.detalle || null;
    if (!det) return 'Sin detalle todavía (llegó antes de abrir esta pantalla, o no se pudo leer)';
    if (det.provisional) return 'confirmando con Wix…';            // v3.1: de la señal; la lista lo confirma o lo reemplaza
    if (det.sinDetalle) return '';
    var xs = [];
    if (porConfirmarMarket(t)) xs.push('pendiente hasta confirmar su check-in ' + dondeMarket(t));   // Olmo 24-nov
    if (!det.market && !det.sinFicha) { var sd = det.saldo ? textoSaldo(String(det.saldo), entero(det.libres), entero(det.reservadas)) : ''; xs.push(String(det.plan || 'sin plan') + (sd ? ' · ' + sd : '')); }
    (det.insignias || []).forEach(function (x) { if (x.tipo !== 'primera' && x.tipo !== 'cumple' && x.texto) xs.push(String(x.texto)); });
    return xs.join(' · ');
  }

  /** Un renglón: hora · círculo · nombre y clase (y la línea gris) · a la derecha el tema en pastilla (o ✓ discreto). */
  /** Olmo 23-nov: «un punto verde al lado del globo de la última que hizo check-in, parpadeando 1 min, y la anterior con un
   *  punto naranja»: de las llegadas de la lista y las que ya trajo la señal (`recientes`, con su hora), la más nueva y la
   *  anterior. → { ultima: id, segunda: id, parpadea }. */
  function puntosLlegada(ts, recientes, ahoraMs) {
    var porId = {};
    [].concat(ts || [], recientes || []).forEach(function (t) {
      var h = t && Date.parse(t.hora || '');
      if (!t || !t.id || !isFinite(h)) return;
      if (!tiene(porId, t.id) || porId[t.id] < h) porId[t.id] = h;
    });
    var xs = Object.keys(porId).sort(function (a, b) { return porId[b] - porId[a]; });
    return { ultima: xs[0] || null, segunda: xs[1] || null, parpadea: !!xs[0] && ahoraMs - porId[xs[0]] < PUNTO_PARPADEA_MS };
  }
  var PUNTOS = { ultima: null, segunda: null, parpadea: false };
  /** El punto de una persona (dentro de su círculo, a la derecha), si es la última o la penúltima en llegar. */
  function ponerPunto(doc, circ, id) {
    if (!id || (id !== PUNTOS.ultima && id !== PUNTOS.segunda)) return;
    var u = id === PUNTOS.ultima, d = el(doc, 'span', 'punto-llegada ' + (u ? 'p-ultima' + (PUNTOS.parpadea ? ' parpadea' : '') : 'p-segunda'));
    d.setAttribute('title', u ? 'La última que hizo check-in' : 'La anterior en hacer check-in');
    circ.appendChild(d);
  }
  /** «Por resolver» (Olmo 23-nov: «los que van a estar pendientes en el bloque, parte baja, un poco más gris»): por clase,
   *  quien reservó, aún no llega y TRAE pendiente (de «Faltan por llegar»). Sin quien ya tiene renglón (llegó o la señal ya
   *  la trajo). → [{ clase, faltan }] */
  function porLlegarConTema(ps, ts) {
    var ya = {};
    (ts || []).forEach(function (t) { if (t && t.id) ya[t.id] = 1; });
    var out = [];
    (ps || []).forEach(function (p) {
      var fs = (Array.isArray(p.faltan) ? p.faltan : []).filter(function (f) {
        if (!f || f.market || !f.id || ya[f.id]) return false;
        var m = marcasDe(f);
        return m.t.length || m.i.some(function (x) { return x.i === '🌱'; });   // 🌱 primera clase también (Olmo 23-nov)
      });
      if (fs.length) out.push({ clase: p, faltan: fs });
    });
    return out;
  }
  /** Renglón gris de quien aún no llega y trae pendiente: círculo de su elemento, nombre, su plan y sus temas. */
  function filaPorLlegar(doc, f, ahora) {
    var m = marcasDe(f), t0 = m.t[0], color = t0 && tiene(COLOR_TEMA, t0.c) ? t0.c : 'neutro';
    var li = el(doc, 'li', 'fila por-llegar c-' + (t0 ? color : 'primera'));
    li.appendChild(el(doc, 'div', 'f-hora', 'por llegar'));
    var circ = el(doc, 'div', 'circulo' + (m.p.el ? ' ' + m.p.el : ''), String(f.iniciales || '?'));
    circ.setAttribute('aria-hidden', 'true');
    li.appendChild(circ);
    var info = el(doc, 'div', 'f-info'), l1 = el(doc, 'div', 'f-l1');
    l1.appendChild(nombreNodo(doc, String(f.nombre || 'Alumna') + (f.lugares >= 2 ? ' (' + f.lugares + ' lugares)' : ''), f.ficha, 'nombre'));
    info.appendChild(l1);
    var meta = [m.p.n, textoSaldo(m.p.q, m.p.l, m.p.r), m.p.v ? textoVigencia(m.p.v, ahora) : ''].filter(Boolean).join(' · ');
    if (meta) { var mm = el(doc, 'div', 'f-meta', meta); mm.setAttribute('title', meta); info.appendChild(mm); }
    li.appendChild(info);
    var temas = el(doc, 'div', 'f-temas');
    m.t.forEach(function (y) {
      var c = tiene(COLOR_TEMA, y.c) ? y.c : 'neutro', pl = el(doc, 'span', 'pill ' + c);
      pl.appendChild(el(doc, 'span', 'pill-tema', String(y.i || '•') + ' ' + String(y.t || '')));
      temas.appendChild(pl);
    });
    if (m.i.some(function (x) { return x.i === '🌱'; })) { var pp = el(doc, 'span', 'pill primera'); pp.appendChild(el(doc, 'span', 'pill-tema', '🌱 Primera clase')); temas.appendChild(pp); }
    li.appendChild(temas);
    var dg = datosGlobo(f, m, 'falta', ahora);
    li.setAttribute('aria-label', textoGlobo(dg));
    conGlobo(doc, li, dg);
    return li;
  }
  /** «¿Compró?»: Compró / No compró / Lo piensa (Olmo 23-nov) y Reservó otra clase (Olmo 4-dic); lo que se marca va a OS.hera
   *  (bandeja KioscoMuestras). «No compró» NO guarda: abre su submenú en la misma tarjeta (razón, nota, Guardar, Descartar,
   *  Cancelar). Los demás guardan con un clic. */
  function botonesMuestra(doc, t) {
    var g = el(doc, 'div', 'f-muestra'), sub = submenuAbierto(t) ? submenuMuestra[t.id] : null;
    g.appendChild(el(doc, 'span', 'f-muestra-q', '¿Compró?'));
    ['compro', 'no-compro', 'lo-piensa', 'agendo'].forEach(function (r) {
      var b = focable(el(doc, 'button', 'b-muestra m-' + r + (r === 'no-compro' && sub ? ' abierto' : ''), MUESTRA[r]), t.id, 'm:' + r);
      b.type = 'button';
      if (r === 'no-compro') {
        b.setAttribute('title', 'Elegir por qué no compró (y una nota) antes de guardar');
        b.setAttribute('aria-expanded', sub ? 'true' : 'false');
        if (b.addEventListener) b.addEventListener('click', function () { abrirNoCompro(t); });
      } else {
        b.setAttribute('title', r === 'agendo' ? 'No compró hoy pero dejó agendada otra clase y ahí paga su plan: se guarda y ese día sale «💳 Quedó en pagar su plan hoy»'
          : 'Guardar «' + MUESTRA[r] + '» en el registro de primeras clases (OS.hera)');
        if (b.addEventListener) b.addEventListener('click', function () { if (alMarcarMuestra) alMarcarMuestra(t.id, r, b); });
        conEnvio(b, t.id, r);
      }
      g.appendChild(b);
    });
    if (sub) g.appendChild(submenuNoCompro(doc, t, sub));
    return g;
  }
  /** Submenú de «No compró» (Olmo 4-dic): la razón (una), una nota opcional (200; con «Otra», obligatoria), «Guardar», «🚫
   *  Descartar · solo vino por la clase gratis» (no compró y sin seguimiento de venta nunca más) y «Cancelar». Su estado vive
   *  en `submenuMuestra`: el repintado de cada sondeo lo vuelve a armar igual, con lo escrito, el foco y el cursor. */
  function submenuNoCompro(doc, t, sub) {
    var box = el(doc, 'div', 'f-nocompro');
    box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Por qué no compró');
    var rz = el(doc, 'div', 'f-razones');
    RAZONES.forEach(function (x) {
      var on = sub.razon === x[0], b = focable(el(doc, 'button', 'b-razon' + (on ? ' activo' : ''), x[1]), t.id, 'r:' + x[0]);
      b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (b.addEventListener) b.addEventListener('click', function () { sub.razon = x[0]; if (alEditarMuestra) alEditarMuestra(); });
      rz.appendChild(b);
    });
    box.appendChild(rz);
    // Revisión 2 (4-dic): la otra compu la marcó mientras este submenú estaba abierto: se avisa aquí y «Guardar» la cambia
    // a sabiendas (manda `antes` = esa marca; si cambió otra vez, el servidor vuelve a avisar).
    var enAhora = marcaEn(t);
    // Revisión 3 (4-dic): sin role="alert" (es un nodo nuevo en cada repintado y el lector de pantalla lo repetía cada 15 s):
    // se anuncia UNA vez, al detectarlo, en la región viva #vivoMuestra (que no se repinta).
    var nueva = enAhora !== sub.antes && (!sub.otra || sub.otra.en !== enAhora);
    if (nueva) sub.otra = { en: enAhora, r: resultadoMuestra(t) };
    if (sub.otra) {
      var txAv = '⚠ Mientras tanto la marcaron ' + (tiene(MUESTRA, sub.otra.r) ? '«' + MUESTRA[sub.otra.r] + '»' : 'distinto') + ' en otra compu: si guardas, la cambias.';
      box.appendChild(el(doc, 'div', 'f-nocompro-aviso', txAv));
      var vivo = nueva && doc.getElementById ? doc.getElementById('vivoMuestra') : null;
      if (vivo) vivo.textContent = String(t.nombre || 'Clienta') + ': ' + txAv;
    }
    var ta = el(doc, 'textarea', 'f-nota-texto');
    ta.value = String(sub.nota || '').slice(0, TOPE_NOTA); ta.maxLength = TOPE_NOTA; ta.rows = 2; ta.notaId = t.id;
    ta.setAttribute('placeholder', sub.razon === 'otra' ? 'Escribe por qué (obligatoria con «Otra»)' : 'Nota (opcional) · sin teléfonos ni correos');
    ta.setAttribute('aria-label', 'Nota de por qué no compró');
    notasVivas[t.id] = ta;
    box.appendChild(ta);
    var pie = el(doc, 'div', 'f-nocompro-pie');
    var cuenta = el(doc, 'span', 'm-cuenta', ta.value.length + '/' + TOPE_NOTA);
    var guardar = focable(el(doc, 'button', 'b-muestra m-guardar', 'Guardar'), t.id, 'guardar');
    guardar.type = 'button'; guardar.disabled = !listoNoCompro(sub);
    conEnvio(guardar, t.id, 'guardar');
    guardar.setAttribute('title', 'Guardar «No compró» con la razón y la nota');
    var desc = focable(el(doc, 'button', 'b-muestra m-descartar', '🚫 Descartar · solo vino por la clase gratis'), t.id, 'descartar');
    desc.type = 'button'; desc.setAttribute('title', 'No compró y no se le da seguimiento de venta nunca más (vino solo por la clase gratis, sin intención de compra)');
    conEnvio(desc, t.id, 'descartar');
    var canc = focable(el(doc, 'button', 'b-muestra m-cancelar', 'Cancelar'), t.id, 'cancelar');
    canc.type = 'button'; canc.setAttribute('title', 'Cerrar sin guardar');
    if (ta.addEventListener) {
      ta.addEventListener('focus', function () { if (!restaurandoNota) sub.tecleo = Date.now(); });
      ta.addEventListener('compositionstart', function () { sub.componiendo = Date.now(); sub.tecleo = Date.now(); });
      ta.addEventListener('compositionend', function () { sub.componiendo = 0; sub.tecleo = Date.now(); });
    }
    if (ta.addEventListener) ta.addEventListener('input', function () {
      sub.tecleo = Date.now();
      if (String(ta.value).length > TOPE_NOTA) ta.value = String(ta.value).slice(0, TOPE_NOTA);
      sub.nota = String(ta.value);
      cuenta.textContent = sub.nota.length + '/' + TOPE_NOTA;
      guardar.disabled = !listoNoCompro(sub);
      conEnvio(guardar, t.id, 'guardar');                        // revisión 4-dic: teclear no rearma un «Guardando…»
    });
    if (guardar.addEventListener) guardar.addEventListener('click', function () {
      if (listoNoCompro(sub) && alMarcarMuestra) alMarcarMuestra(t.id, 'no-compro', guardar, { razon: sub.razon, nota: sub.nota, antes: sub.otra ? sub.otra.en : sub.antes });
    });
    if (desc.addEventListener) desc.addEventListener('click', function () {
      if (alMarcarMuestra) alMarcarMuestra(t.id, 'no-compro', desc, { razon: 'aprovecho', nota: sub.nota, descartada: true, antes: sub.otra ? sub.otra.en : sub.antes });
    });
    if (canc.addEventListener) canc.addEventListener('click', function () { cerrarNoCompro(t.id); delete editandoMuestra[t.id]; if (alEditarMuestra) alEditarMuestra(); });
    pie.appendChild(cuenta); pie.appendChild(guardar); pie.appendChild(desc); pie.appendChild(canc);
    box.appendChild(pie);
    return box;
  }
  /** El ✎ de una marca de muestra ya guardada: reabre los botones (y, si fue «No compró», su submenú con razón y nota). */
  function botonMarcaMuestra(doc, t, texto) {
    var cm = focable(el(doc, 'button', 'chip-muestra', texto), t.id, 'chip');
    cm.type = 'button'; cm.setAttribute('title', 'Cambiar la marca');
    if (cm.addEventListener) cm.addEventListener('click', function () {
      editandoMuestra[t.id] = 1;
      if (resultadoMuestra(t) === 'no-compro') abrirNoCompro(t); else if (alEditarMuestra) alEditarMuestra();
    });
    return cm;
  }
  /** Revisión 3 (4-dic): la marca ya guardada de quien ocupa renglón por OTRO pendiente (💳 con su 🛍️ «2ª clase sin plan»
   *  o su cobro; 🌱 con su 💵): el chip del subtítulo solo sale sin renglón, así que aquí iba sin marca ni ✎ («Compró» y
   *  seguía «Quedó en pagar su plan hoy»; el «⚠ no veo su reserva en Wix» no se veía en ningún lado). */
  function marcaMuestraNodo(doc, t) {
    var x = el(doc, 'span', 'chip chip-primera f-marca-muestra');
    x.appendChild(el(doc, 'span', null, (esPrimera(t) ? '🌱' : '💳') + ' '));
    x.appendChild(botonMarcaMuestra(doc, t, textoChipMuestra(t) + ' ✎'));
    return x;
  }
  function fila(doc, t, ahoraMs, animar, agrupada) {
    var det = t.detalle || null, ps = pastillasDe(t);
    var li = el(doc, 'li', 'fila');
    if (t.prioridad === 1) li.className += ' con-pendiente c-' + (ps.length ? ps[0].color : 'neutro');   // ps[0] = su pendiente más urgente
    else if (porMarcarMuestra(t)) li.className += ' con-pendiente ' + (esPrimera(t) ? 'c-primera' : 'c-pago');   // Olmo 4-dic: 💳 aviso de cobro
    else if (porConfirmarMarket(t)) li.className += ' con-pendiente c-market';   // 🎟️ sin confirmar su check-in en su app
    else if (ps.length && ps[0].color === 'primera') li.className += ' c-primera';
    else if (det && det.market) li.className += ' c-neutro';      // 🎟️ marketplace
    else if (!ps.length && det) li.className += ' tenue';          // tenue = «se sabe que no trae nada»; sin detalle, no
    if (ahoraMs - (t.desde || 0) < MARCA_NUEVA_MS && t.nueva) li.className += ' nueva' + (animar ? ' entra' : '');
    if (submenuAbierto(t)) li.className += ' con-submenu';        // revisión 3 (4-dic): en celular, el submenú baja a su línea
    if (t.provisional) { li.className += ' provisional'; li.setAttribute('title', 'Lo dijo el check-in de la tablet; Wix todavía no lo muestra (se confirma solo)'); }
    var h = el(doc, 'div', 'f-hora', t.hora ? hora(t.hora) : '—');
    var origen = t.origen === 'panel' ? 'panel aprox.' : t.origen === 'panel-tarde' ? 'sin hora' : '';
    if (origen) { var sm = el(doc, 'small', null, origen);
      sm.setAttribute('title', t.origen === 'panel' ? 'Check-in marcado en el panel de Wix: hora aproximada (cuando lo vio esta pantalla)' : 'Check-in marcado en el panel de Wix cuando esta pantalla estaba cerrada: hora desconocida');
      h.appendChild(sm); }
    li.appendChild(h);
    var circ = el(doc, 'div', 'circulo', t.iniciales || '?');
    if (t.market) circ.className += ' market';
    else if (det && tiene(ELEMENTOS, det.elemento)) circ.className += ' ' + det.elemento;
    circ.setAttribute('aria-hidden', 'true');
    ponerPunto(doc, circ, t.id);
    li.appendChild(circ);
    var info = el(doc, 'div', 'f-info');
    var l1 = el(doc, 'div', 'f-l1');
    var conDobles = !!(det && (det.pendientes || []).some(function (p) { return p.tipo === 'dobles'; }));   // «2 lugares» ya va en su 👥
    l1.appendChild(nombreNodo(doc, String(t.nombre || 'Alumna') + (t.lugares >= 2 && !conDobles ? ' (' + t.lugares + ' lugares)' : ''), det && det.ficha, 'nombre'));
    // Agrupada bajo el subtítulo de su clase (v3), el renglón ya no la repite.
    if (!agrupada) l1.appendChild(el(doc, 'span', 'f-clase', ' · ' + claseCorta(t.clase) + (t.clase && t.clase.coach ? ' · ' + t.clase.coach : '')));
    info.appendChild(l1);
    var meta = metaDe(t), conGl = conDetalleGlobo(t);
    if (meta) { var m = el(doc, 'div', 'f-meta', meta); if (!conGl) m.setAttribute('title', meta); info.appendChild(m); }   // se corta con «…»: completo en el globo
    li.appendChild(info);
    if (conGl) {                                                // el globo en su nombre y su círculo (las pastillas traen el suyo)
      var dgl = datosGlobo({ nombre: t.nombre, lugares: t.lugares, u: t.u }, marcasDeDetalle(t.detalle), 'llego', ahoraMs);
      info.setAttribute('aria-label', textoGlobo(dgl));
      conGlobo(doc, info, dgl); conGlobo(doc, circ, dgl);
    }
    if (ps.length) {
      var temas = el(doc, 'div', 'f-temas');
      ps.forEach(function (x) { temas.appendChild(pastilla(doc, x, t)); });
      if (porMarcarMuestra(t)) temas.appendChild(botonesMuestra(doc, t));
      else if (esMuestra(t) && !t.market && resultadoMuestra(t)) temas.appendChild(marcaMuestraNodo(doc, t));
      if (porConfirmarMarket(t)) temas.appendChild(botonesMarket(doc, t));
      li.appendChild(temas);
    } else if (det && !det.sinDetalle) {
      var col = el(doc, 'div', 'f-temas'), ok = el(doc, 'span', 'f-ok', '✓');
      ok.setAttribute('title', 'Sin pendientes al llegar'); ok.setAttribute('aria-label', 'Sin pendientes');
      col.appendChild(ok); li.appendChild(col);
    }
    return li;
  }

  // La entrada animada sale UNA vez por llegada (cada sondeo repinta todo: sin esto, destellaba en cada sondeo, y doble).
  var animadas = {};
  /** Subtítulo de una clase: «Reformer 7:30 am · Coach» (en «Se van yendo», «Terminó 8:20 pm · Reformer 7:30 pm · Coach ·
   *  hace 5 min»), a la derecha «2 con tema · 5/7 llegaron», y abajo los chips 🌱/🎂 de quien no ocupa renglón. */
  // Revisión 3: el marketplace sin confirmar de la mañana dice «hace 5 h», no «hace 310 min».
  function haceFin(ms) { var m = Math.max(0, Math.round(ms / 60000)); return m >= 90 ? Math.floor(m / 60) + ' h' : m + ' min'; }
  function subtitulo(doc, g, resumen, ahora, conFin) {
    var c = g.clase || {}, li = el(doc, 'li', conFin ? 'sub-fin' : 'sub-clase'), f = finClase(c);
    var tit = (conFin ? 'Terminó ' + hora(new Date(f).toISOString()) + ' · ' : '') + claseCorta(c) + (c.coach ? ' · ' + c.coach : '') +
      (conFin ? ' · hace ' + haceFin(ahora - f) : '');
    var lc = ligaClase(c);
    if (lc) {
      var a = el(doc, 'a', 'sub-titulo sub-liga', tit);
      a.href = lc; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.setAttribute('title', 'Abrir en Wix las reservas de hoy de ' + (c.servicioNombre || c.disciplina || 'esta clase') + ' (ahí está «Canjear sesión»)');
      li.appendChild(a);
    } else li.appendChild(el(doc, 'span', 'sub-titulo', tit));
    var cta = cuentaGrupo(g, resumen);
    if (cta) li.appendChild(el(doc, 'span', 'sub-cuenta', cta));
    if (g.chips.length) {
      var ch = el(doc, 'span', 'sub-chips');
      g.chips.forEach(function (t) {
        if (chipsDe(t).length) {
          var esChipMuestra = chipsDe(t)[0] === '🌱' || chipsDe(t)[0] === '💳';
          var x = el(doc, 'span', 'chip ' + (esChipMuestra ? 'chip-primera' : 'chip-cumple'));
          x.appendChild(el(doc, 'span', null, chipsDe(t).join('') + ' '));
          x.appendChild(nombreNodo(doc, nombreCorto(t.nombre), t.detalle && t.detalle.ficha, null));
          if (esChipMuestra && resultadoMuestra(t)) {
            // Revisión 23-nov: se puede corregir (clic equivocado, o «Lo piensa» que después compró): reabre los botones.
            // Olmo 4-dic: «No compró (Precio)», «Descartada», «Reservó otra clase · vie 12-dic»; si fue «No compró», el ✎
            // abre también su submenú con la razón y la nota de antes.
            x.appendChild(botonMarcaMuestra(doc, t, ' · ' + textoChipMuestra(t) + ' ✎'));
          }
          if (conDetalleGlobo(t)) conGlobo(doc, x, datosGlobo({ nombre: t.nombre, lugares: t.lugares, u: t.u }, marcasDeDetalle(t.detalle), 'llego', ahora));
          else x.setAttribute('title', chipsDe(t)[0] === '🌱' ? 'Primera clase en Hera: recibirla' : chipsDe(t)[0] === '💳' ? 'Quedó en pagar su plan hoy (su muestra fue «Reservó otra clase»)' : 'Cumple años hoy: felicitarla');
          ch.appendChild(x);
        }
        // Olmo 24-nov: marketplace con su check-in ya hecho en su app: «🎟️ Fitpass · check-in hecho ✎» (tocar = corregir).
        if (chipMarket(t)) {
          var mk = el(doc, 'span', 'chip chip-market');
          mk.appendChild(el(doc, 'span', null, '🎟️ ' + (t.market ? '' : nombreCorto(t.nombre) + ' · ') + marcaMarket(t) + ' '));
          var me = focable(el(doc, 'button', 'chip-muestra', '· check-in hecho ✎'), t.id, 'chip-mk');
          me.type = 'button'; me.setAttribute('title', 'Corregir: todavía no se hizo su check-in ' + dondeMarket(t));
          if (me.addEventListener) me.addEventListener('click', function () { editandoMarket[t.id] = 1; if (alEditarMarket) alEditarMarket(); });
          mk.appendChild(me);
          ch.appendChild(mk);
        }
        // v3.1: equipo o Lobas: «equipo · 💵 sin canjear · Clienta A.» en gris (informativo, sin renglón).
        if (equipoDe(t).length) {
          var q = el(doc, 'span', 'chip chip-equipo');
          q.appendChild(el(doc, 'span', null, equipoDe(t).map(textoEquipo).join(' · ') + ' · '));
          q.appendChild(nombreNodo(doc, nombreCorto(t.nombre), t.detalle && t.detalle.ficha, null));
          if (conDetalleGlobo(t)) conGlobo(doc, q, datosGlobo({ nombre: t.nombre, lugares: t.lugares, u: t.u }, marcasDeDetalle(t.detalle), 'llego', ahora));
          else q.setAttribute('title', TEXTO_EQUIPO);
          ch.appendChild(q);
        }
      });
      li.appendChild(ch);
    }
    return li;
  }
  /** Cuántos renglones le tocan a cada grupo (tope 12 por bloque), por turnos: ninguna clase se queda sin renglones porque
   *  otra llenó el bloque (revisión 21-nov: la clase en curso tapaba a la que está llegando). */
  function reparto(gs, tope) {
    var n = gs.map(function () { return 0; }), quedan = tope, hubo = true;
    while (quedan > 0 && hubo) {
      hubo = false;
      gs.forEach(function (g, i) { if (quedan > 0 && n[i] < g.filas.length) { n[i]++; quedan--; hubo = true; } });
    }
    return n;
  }
  /** Los renglones que se pintan de un grupo: los `n` más nuevos y (revisión 4-dic) SIEMPRE el que tiene abierto el
   *  submenú de «No compró», aunque el tope lo deje fuera (si no, su nota dejaba de pintarse a media escritura y lo tecleado
   *  ya no iba a ningún lado). */
  function filasVisibles(g, n) { return g.filas.filter(function (t, k) { return k < n || submenuAbierto(t); }); }
  /** Ids de los renglones que se ven en un bloque (los más nuevos de cada clase). */
  function visibles(ts, yendo) {
    var gs = agrupar(ts, [], yendo), n = reparto(gs, TOPE_BLOQUE), out = {};
    gs.forEach(function (g, i) { filasVisibles(g, n[i]).forEach(function (t) { out[t.id] = 1; }); });
    return out;
  }
  /** Un bloque de la lista, agrupado por clase (v3): subtítulo y sus renglones (tope 12 por bloque, repartido entre clases;
   *  cada clase dice «y N más de esta clase» si se le esconden). */
  function pintarBloque(doc, ul, ts, chips, resumen, ahora, conFin, porLlegar) {
    vaciar(ul);
    var gs = agrupar(ts, chips, conFin, porLlegar), n = reparto(gs, TOPE_BLOQUE);
    gs.forEach(function (g, i) {
      ul.appendChild(subtitulo(doc, g, resumen, ahora, conFin));
      var vs = filasVisibles(g, n[i]);
      vs.forEach(function (t) { ul.appendChild(fila(doc, t, ahora, !animadas[t.id], true)); });
      var resto = g.filas.length - vs.length;
      if (resto > 0) ul.appendChild(el(doc, 'li', 'sub-mas', 'y ' + resto + ' más de esta clase'));
      // Abajo y en gris: las que aún no llegan y traen pendiente (al hacer check-in suben arriba como renglón normal).
      if (g.faltan.length) {
        ul.appendChild(el(doc, 'li', 'sub-porllegar', 'Aún no llegan · traen pendiente o es su primera clase (' + g.faltan.length + ')'));
        g.faltan.forEach(function (f) { ul.appendChild(filaPorLlegar(doc, f, ahora)); });
      }
    });
    ul.hidden = !ts.length && !(chips || []).length && !(porLlegar || []).length;
  }
  // Primeras clases sin marcar (Olmo, 30-dic): { filas, leido, falla } de la acción `primerasPendientes`; null = no se ha leído.
  var primerasPend = null;
  function leerPrimeras(v) {
    if (!Array.isArray(v)) return null;
    return v.filter(function (f) { return f && /^[A-Za-z0-9_-]{4,60}$/.test(String(f.id)) && isFinite(Date.parse(f.inicio)); }).map(function (f) {
      return { id: String(f.id), nombre: String(f.nombre || 'Clienta').slice(0, 80), inicio: f.inicio, ficha: f.ficha, disciplina: String(f.disciplina || 'Clase').slice(0, 40), coach: f.coach ? String(f.coach).slice(0, 40) : '',
        muestra: f.muestra, muestraEn: f.muestraEn, muestraRazon: f.muestraRazon, muestraDescartada: f.muestraDescartada, detalle: { insignias: [{ tipo: 'primera' }] } };
    });
  }
  function filaPrimera(doc, t, ahora) {
    var li = el(doc, 'li', 'pp-fila'), q = el(doc, 'div', 'pp-quien');
    q.appendChild(nombreNodo(doc, t.nombre, t.ficha, 'le-nombre'));
    q.appendChild(el(doc, 'span', 'le-paso', cuandoClase(Date.parse(t.inicio), ahora) + ' · ' + t.disciplina + (t.coach ? ' · ' + t.coach : '')));
    li.appendChild(q);
    li.appendChild(porMarcarMuestra(t) ? botonesMuestra(doc, t) : marcaMuestraNodo(doc, t));
    return li;
  }
  /** Va dentro de `pintar`: comparte con la lista los botones, el foco y la nota de «No compró». `yaSalen` = las que ya están arriba. */
  function pintarPrimeras(doc, ahora, yaSalen) {
    var blo = doc.getElementById('bloquePrimeras'), ul = doc.getElementById('listaPrimeras'), nota = doc.getElementById('notaPrimeras');
    if (!blo || !ul) return;
    var est = primerasPend, fs = ((est && est.filas) || []).filter(function (t) { return !yaSalen.some(function (y) { return y.id === t.id; }); });
    vaciar(ul);
    fs.forEach(function (t) { ul.appendChild(filaPrimera(doc, t, ahora)); });
    blo.abiertas = fs.filter(porMarcarMuestra).length;
    doc.getElementById('cuentaPrimeras').textContent = blo.abiertas ? '(' + blo.abiertas + ')' : '';
    nota.textContent = !est || !est.falla ? '' : est.leido ? 'No se pudo actualizar. Esto es de las ' + hora(new Date(est.leido).toISOString()) + '; se vuelve a intentar sola.' : 'No se pudo leer si quedaron primeras clases sin marcar. Se vuelve a intentar sola.';
    nota.hidden = !nota.textContent;
    ul.hidden = !fs.length;
    blo.hidden = !fs.length && nota.hidden;
  }

  function pintar(doc, estado, ahoraMs, provs, recientes, forzar) {
    // Revisión 2 (4-dic): escribiendo la nota, un repintado de fondo no toca la lista (notaEnUso); uno de recepción, sí.
    // Revisión 3 (4-dic): `forzar` = true (un clic de recepción) o el id de la tarjeta cuya respuesta llegó (guardado,
    // error, check-in del marketplace): esa respuesta solo repinta si la nota que se escribe es de ESA tarjeta; la
    // respuesta lenta de otra tarjeta ya no tira el textarea a media palabra (se ve en el siguiente repintado).
    var enUso = notaEnUso(doc), congelada = enUso != null && forzar !== true && !(typeof forzar === 'string' && forzar === String(enUso));
    var focoAntes = congelada ? null : claveFoco(doc);
    if (!congelada) { guardarFocoNota(doc); notasVivas = {}; focables = {}; }   // Olmo 4-dic: la nota sobrevive al repintado
    var ts = conProvisionales((estado && estado.tarjetas) || [], provs), ahora = ahoraMs || Date.now();
    var b = bloques(ts, ahora), tx = textosLista(b, estado && estado.total), hay = b.van.length + b.yendo.length + b.market.length;
    var resumen = (estado && estado.clases) || [];
    PUNTOS = puntosLlegada(ts, recientes, ahora);
    var pl = porLlegarConTema((estado && estado.proximas) || [], [].concat(ts, recientes || [])), npl = pl.length;
    if (!congelada) {
      pintarBloque(doc, doc.getElementById('van'), b.van, b.chipsVan, resumen, ahora, false, pl);
      pintarBloque(doc, doc.getElementById('yendo'), b.yendo, b.chipsYendo, resumen, ahora, true);
      ts.forEach(function (t) { if (t.nueva) animadas[t.id] = 1; });
    }
    // Los dos bloques con su separador salen siempre que haya alguien en la lista (el vacío dice «nadie»); un 🌱/🎂 solo
    // (sin pendiente) también los abre: su chip va en el subtítulo de su clase.
    var conChips = !!(b.chipsVan.length + b.chipsYendo.length + npl);
    doc.getElementById('bloqueVan').hidden = !hay && !conChips;
    doc.getElementById('bloqueYendo').hidden = !hay && !conChips;
    doc.getElementById('vacioVan').hidden = !!(b.van.length + b.chipsVan.length + npl);
    doc.getElementById('vacioYendo').hidden = !!(b.yendo.length + b.chipsYendo.length);
    doc.getElementById('cuentaVan').textContent = b.van.length ? '(' + b.van.length + ')' : '';
    doc.getElementById('cuentaYendo').textContent = b.yendo.length ? '(' + b.yendo.length + ')' : '';
    // Olmo 24-nov (revisión 1): el marketplace sin confirmar de clases que terminaron hace más de 45 min, en su propio bloque
    // (con su propio tope): no le quita lugar en «Se van yendo» a los pendientes de la clase que acaba de terminar.
    var um = doc.getElementById('market'), bm = doc.getElementById('bloqueMarket');
    if (um && !congelada) pintarBloque(doc, um, b.market, b.chipsMarket, resumen, ahora, true);
    if (bm) bm.hidden = !b.market.length && !b.chipsMarket.length;
    var cm = doc.getElementById('cuentaMarket');
    if (cm) cm.textContent = b.market.length ? '(' + b.market.length + ')' : '';
    var sr = doc.getElementById('sinResolver');
    sr.hidden = !!hay || conChips;
    sr.className = 'vacio-mini' + (tx.ok ? '' : ' espera');
    if (!congelada) pintarPrimeras(doc, ahora, b.van.concat(b.yendo));
    conBajas(doc, hay, tx);
    doc.getElementById('conteo').textContent = tx.conteo;
    var nota = doc.getElementById('notaHoras');
    if (nota) { nota.textContent = ts.length && estado && !estado.horas ? TEXTOS.sinHoras : ''; nota.hidden = !nota.textContent; }
    pintarProximas(doc, (estado && estado.proximas) || [], ahora, (estado && estado.sinPagina) || []);
    var at = doc.getElementById('avisoTablet');
    if (at) { at.textContent = avisoTablet(estado && estado.tablet, ahora, !!(estado && estado.activo)); at.hidden = !at.textContent; }
    if (!congelada) { restaurarFocoNota(); if (!notaConFoco()) restaurarFoco(focoAntes); }
    return b;
  }

  /** Lugares que faltan en una clase: cada persona su número de lugares (con invitada, 2) y el marketplace su «×N». */
  function lugaresFaltan(fs) {
    return (fs || []).reduce(function (s, f) {
      var m = f && f.market ? /×\s*(\d+)\s*$/.exec(String(f.nombre || '')) : null;
      return s + (m ? Number(m[1]) : Math.max(1, Number(f && f.lugares) || 1));
    }, 0);
  }
  var COLOR_TEMA = { pago: 1, canje: 1, offline: 1, pausa: 1, nota: 1, neutro: 1 };
  /** Temas compactos de una persona de «Faltan por llegar» (`m` del servidor, validado): { t: [{i, t, c}], i: [{i, t}], eq }. */
  function marcasDe(f) {
    var m = f && f.m && typeof f.m === 'object' ? f.m : null;
    var arr = function (v) { return Array.isArray(v) ? v.filter(function (x) { return x && typeof x === 'object'; }) : []; };
    var pl = m && m.p && typeof m.p === 'object' ? m.p : {}, txt = function (v, n) { return typeof v === 'string' ? v.slice(0, n) : ''; };
    return { t: arr(m && m.t).slice(0, 4), i: arr(m && m.i).slice(0, 3), eq: !!(m && m.eq),
      p: { el: tiene(ELEMENTOS, pl.el) ? pl.el : '', tipo: pl.tipo === 'membresia' || pl.tipo === 'paquete' ? pl.tipo : '',
        n: txt(pl.n, 60), q: txt(pl.q, 20), a: txt(pl.a, 30), v: vigenciaDe(pl.v),
        l: entero(pl.l), r: entero(pl.r), s: siguientesDe(pl.s), u: anteriorDe(pl.u) } };
  }
  /** { t: renueva|termina|vence, f: ISO } validado → { t, ms } o null. */
  function vigenciaDe(v) {
    if (!v || typeof v !== 'object' || !tiene(VIGENCIA, v.t) || typeof v.f !== 'string') return null;
    var ms = Date.parse(v.f);
    return isFinite(ms) ? { t: v.t, ms: ms } : null;
  }
  var VIGENCIA = { renueva: 'Se renueva', termina: 'Termina', vence: 'Vence' };
  /** «Se renueva el 5 dic · en 12 días» (días de calendario en Guadalajara). */
  function textoVigencia(v, ahora) {
    if (!v) return '';
    var dia = function (ms) { try { return new Date(ms).toLocaleDateString('en-CA', { timeZone: ZONA }); } catch (_) { return new Date(ms).toISOString().slice(0, 10); } };
    var d = Math.round((Date.parse(dia(v.ms) + 'T12:00:00Z') - Date.parse(dia(ahora) + 'T12:00:00Z')) / 864e5), f;
    try { f = new Date(v.ms).toLocaleDateString('es-MX', { timeZone: ZONA, day: 'numeric', month: 'short' }).replace('.', ''); } catch (_) { f = dia(v.ms); }
    var cuando = d === 0 ? 'hoy' : d === 1 ? 'mañana' : d > 1 ? 'en ' + d + ' días' : (v.t === 'renueva' ? 'hace ' + (-d) + ' días' : 'ya pasó');
    return VIGENCIA[v.t] + ' el ' + f + ' · ' + cuando;
  }
  /** Sus próximas clases reservadas ([{ i: ISO, d: disciplina }], máx. 3), validadas; null si el servidor no las dice. */
  function siguientesDe(xs) {
    if (!Array.isArray(xs)) return null;
    return xs.filter(function (x) { return x && typeof x.i === 'string' && isFinite(Date.parse(x.i)); }).slice(0, 3)
      .map(function (x) { return { ms: Date.parse(x.i), d: typeof x.d === 'string' ? x.d.slice(0, 40) : 'Clase' }; });
  }
  /** Su clase anterior ({ i: ISO, d, a: si|no|sm }, Olmo 24-nov), validada; null si el servidor no la trae. */
  function anteriorDe(x) {
    if (!x || typeof x !== 'object' || typeof x.i !== 'string' || !isFinite(Date.parse(x.i)) || !tiene(ASIS_HIST, x.a)) return null;
    return { ms: Date.parse(x.i), d: typeof x.d === 'string' && x.d ? x.d.slice(0, 40) : 'Clase', a: x.a };
  }
  /** «hoy 7:00 pm», «mañana 8:00 am», «jue 27 nov · 7:00 am» (día de calendario en Guadalajara). */
  function cuandoClase(ms, ahora) {
    var d = Math.round((Date.parse(diaDe(ms) + 'T12:00:00Z') - Date.parse(diaDe(ahora) + 'T12:00:00Z')) / 864e5), h = hora(new Date(ms).toISOString()), f;
    if (d === 0) return 'hoy ' + h;
    if (d === 1) return 'mañana ' + h;
    if (d === -1) return 'ayer ' + h;
    // Revisión 24-nov: su clase anterior puede ser de hace más de un año; sin el año parecería futura.
    var o = { timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'short' };
    if (Math.abs(d) > 300) o.year = 'numeric';
    try { f = new Date(ms).toLocaleDateString('es-MX', o).replace(/\./g, '').replace(/,/g, '').replace(/ de /g, ' '); } catch (_) { f = diaDe(ms); }
    return f + ' · ' + h;
  }
  /** Sus últimas reservas (Olmo 23-nov, solo de quien no vino), validadas; null si el servidor no las trae. `a`: si (vino),
   *  no («No se presentó») o sm (terminó sin check-in). */
  function histDe(h) {
    if (!h || typeof h !== 'object' || !Array.isArray(h.u)) return null;
    var u = h.u.filter(function (x) { return x && typeof x.i === 'string' && isFinite(Date.parse(x.i)) && (x.a === 'si' || x.a === 'no' || x.a === 'sm'); })
      .slice(0, 8).map(function (x) { return { ms: Date.parse(x.i), d: typeof x.d === 'string' ? x.d.slice(0, 40) : 'Clase', a: x.a }; });
    var fecha = function (v) { return typeof v === 'string' && isFinite(Date.parse(v)) ? Date.parse(v) : null; }, n = entero(h.n);
    return { u: u, seguidas: entero(h.seguidas) || 0, vino: entero(h.vino) || 0, n: n == null ? u.length : n, uv: fecha(h.uv), luego: fecha(h.luego), todas: h.todas === true };
  }
  /** Lo que importa para escribirle (Olmo 23-nov: «si es la primera que falla o van varias»), en una o dos líneas. */
  function resumenHist(hh, ahora) {
    if (!hh || !hh.n) return [];
    var xs = [];
    if (hh.seguidas >= hh.n) {
      if (hh.todas) xs.push(hh.n === 1 ? 'Era su primera reserva' : 'No ha venido a ninguna de sus ' + hh.n + ' reservas');
      else xs.push('No vino a ninguna de sus últimas ' + hh.n + ' reservas');
    } else {
      // seguidas 0 no debería pasar (su clase es una falta); si pasa, no se dice «primera falta».
      if (hh.seguidas === 1) xs.push('Primera falta seguida: a la anterior sí vino');
      else if (hh.seguidas >= 2) xs.push(hh.seguidas + ' faltas seguidas');
      var de = hh.todas ? 'de sus ' + hh.n + ' reservas' : 'de sus últimas ' + hh.n;
      xs.push('Vino a ' + hh.vino + ' ' + de + (hh.seguidas >= 2 && hh.uv != null ? ' · la última vez, ' + cuandoClase(hh.uv, ahora) : ''));
    }
    // Revisión 23-nov: faltó a esta y luego sí vino a otra (p. ej. se cambió de horario sin cancelar).
    if (hh.luego != null) xs.push('Después sí vino: ' + cuandoClase(hh.luego, ahora));
    return xs;
  }
  /** Lo del globo: resumen, sus filas con fecha y si va en alerta (2 faltas seguidas o más); null sin historial. */
  function globoHist(hh, ahora) {
    if (!hh || !hh.n) return null;
    return { res: resumenHist(hh, ahora), alerta: hh.seguidas >= 2,
      filas: hh.u.map(function (y) { return { cuando: cuandoClase(y.ms, ahora), clase: y.d, a: y.a }; }) };
  }
  var ASIS_HIST = { si: '✓ Vino', no: '✕ No vino', sm: '✕ Sin check-in' };
  function entero(v) { return typeof v === 'number' && isFinite(v) && v >= 0 && v < 1000 ? Math.floor(v) : null; }
  /** «5 por usar: 3 sin programar · 2 ya reservadas» (Olmo 23-nov); sin el desglose, «quedan 5». */
  function textoSaldo(q, l, r) {
    if (l == null) return q || '';
    var total = l + (r || 0);
    if (!r) return l === 1 ? 'queda 1 sin programar' : 'quedan ' + l + ' sin programar';
    return total + ' por usar: ' + l + ' sin programar · ' + r + (r === 1 ? ' ya reservada' : ' ya reservadas');
  }
  var NOMBRE_EL = { FUEGO: 'Fuego', AGUA: 'Agua', AIRE: 'Aire', TIERRA: 'Tierra' };
  /** «quedan 4» → «4», «queda 1» → «1», «ilimitado» → «∞»; otra cosa, nada. */
  function numSaldo(q) {
    if (q === 'ilimitado') return '∞';
    var x = /^quedan? (\d{1,3})$/.exec(String(q || ''));
    return x ? x[1] : '';
  }
  /** Las personas de una clase (Olmo 23-nov: «si ya hicieron check-in que no desaparezcan de la clase, que se ponga en
   *  verde»): las que faltan y las que ya llegaron juntas, por nombre (no saltan de lugar al llegar); marketplace al final. */
  function personasProxima(p) {
    var xs = [];
    (Array.isArray(p.faltan) ? p.faltan : []).forEach(function (f) { if (f) xs.push({ f: f, llego: false }); });
    (Array.isArray(p.yaLlegaron) ? p.yaLlegaron : []).forEach(function (f) { if (f) xs.push({ f: f, llego: true }); });
    (Array.isArray(p.noVinieron) ? p.noVinieron : []).forEach(function (f) { if (f) xs.push({ f: f, llego: false, no: true }); });
    return xs.sort(function (a, b) {
      if (!!a.f.market !== !!b.f.market) return a.f.market ? 1 : -1;
      if (a.f.market && (a.llego !== b.llego || !!a.no !== !!b.no)) return (a.llego ? 1 : a.no ? 2 : 0) - (b.llego ? 1 : b.no ? 2 : 0);
      return String(a.f.nombre || '').localeCompare(String(b.f.nombre || ''), 'es');
    });
  }
  /** Olmo 23-nov («de las que ya llegaron también dame los detalles del hover»): el detalle de una llegada con la misma
   *  forma que los temas compactos de «Faltan por llegar», para el mismo globo. */
  var ICONO_INS = { primera: '🌱', hito: '⭐', estrella: '⭐', regreso: '👋', cumple: '🎂' };
  function marcasDeDetalle(det) {
    var vistos = {}, t = [], ins = [], anios = '';
    (det.pendientes || []).forEach(function (p) {
      var k = String(p.icono || '') + '|' + String(p.tema || '');
      if (!p || vistos[k]) return;
      vistos[k] = 1;
      t.push({ i: String(p.icono || '•'), t: String(p.tema || 'Pendiente'), c: String(p.color || 'neutro') });
    });
    (det.insignias || []).forEach(function (x) {
      if (!x) return;
      if (x.tipo === 'anios') anios = String(x.texto || '');
      else if (tiene(ICONO_INS, x.tipo)) ins.push({ i: ICONO_INS[x.tipo], t: String(x.texto || '') });
    });
    var vg = det.vigencia && typeof det.vigencia === 'object' ? vigenciaDe({ t: det.vigencia.tipo, f: det.vigencia.fecha }) : null;
    var sg = Array.isArray(det.siguientes) ? siguientesDe(det.siguientes.map(function (x) { return x && { i: x.inicio, d: x.clase }; })) : null;
    var an = det.anterior && typeof det.anterior === 'object' ? anteriorDe({ i: det.anterior.inicio, d: det.anterior.clase, a: det.anterior.a }) : null;
    return { t: t.slice(0, 4), i: ins.slice(0, 3), eq: !!(det.equipo && det.equipo.length),
      p: { el: tiene(ELEMENTOS, det.elemento) ? det.elemento : '', tipo: det.tipoPlan === 'membresia' || det.tipoPlan === 'paquete' ? det.tipoPlan : '',
        n: typeof det.plan === 'string' ? det.plan.slice(0, 60) : '', q: typeof det.saldo === 'string' ? det.saldo.slice(0, 20) : '', a: anios.slice(0, 30),
        v: vg, l: entero(det.libres), r: entero(det.reservadas), s: sg, u: an } };
  }
  /** ¿Lleva globo? Una llegada con su detalle real (no la provisional de la señal, ni marketplace o sin ficha). */
  function conDetalleGlobo(t) { var d = t && t.detalle; return !!(d && !d.provisional && !d.market && !d.sinFicha && !d.sinDetalle && !t.market); }
  /** Lo que dice el globo de una persona (estructura, sin HTML). */
  function datosGlobo(f, m, estado, ahora) {
    var antG = anteriorDe(f.u) || m.p.u;   // la fresca de esta respuesta (revisión 24-nov) o la del detalle
    return { nombre: String(f.nombre || 'Alumna'), lugares: f.lugares >= 2 ? f.lugares : 0, estado: estado,
      tipo: m.p.tipo === 'membresia' ? 'Miembro' : m.p.tipo === 'paquete' ? 'Paquete' : '', el: m.p.el, anios: m.p.a,
      plan: m.p.n, saldo: textoSaldo(m.p.q, m.p.l, m.p.r), l: m.p.l, r: m.p.r, vig: m.p.v ? textoVigencia(m.p.v, ahora) : '',
      sigs: m.p.s ? m.p.s.map(function (y) { return { cuando: cuandoClase(y.ms, ahora), clase: y.d }; }) : null,
      temas: m.t, ins: m.i, eq: m.eq, hist: estado === 'no' ? globoHist(histDe(f.h), ahora) : null,
      ant: antG ? { cuando: cuandoClase(antG.ms, ahora), clase: antG.d, a: antG.a } : null };
  }
  var ESTADO_GLOBO = { falta: 'Falta por llegar', llego: 'Ya llegó ✓', no: 'No vino' };
  /** El mismo contenido en una línea por dato (aria-label y pruebas). */
  function textoGlobo(g) {
    var xs = [g.nombre + (g.lugares ? ' · ' + g.lugares + ' lugares' : '')];
    if (g.plan || g.saldo) xs.push([g.plan, g.saldo].filter(Boolean).join(' · '));
    var quien = [g.tipo, g.el ? NOMBRE_EL[g.el] : '', g.anios].filter(Boolean);
    if (quien.length) xs.push(quien.join(' · '));
    if (g.vig) xs.push(g.vig);
    if (g.sigs) xs.push(g.sigs.length ? 'Próximas: ' + g.sigs.map(function (y) { return y.cuando + ' ' + y.clase; }).join('; ') : 'Sin otras clases reservadas');
    if (g.ant && !g.hist) xs.push('Anterior: ' + g.ant.cuando + ' ' + g.ant.clase + ': ' + ASIS_HIST[g.ant.a]);
    if (g.hist) {
      xs.push('Reservas pasadas: ' + g.hist.res.join(' · '));
      g.hist.filas.forEach(function (y) { xs.push(y.cuando + ' ' + y.clase + ': ' + ASIS_HIST[y.a]); });
    }
    g.temas.forEach(function (y) { xs.push(String(y.i || '') + ' ' + String(y.t || '')); });
    g.ins.forEach(function (y) { xs.push(String(y.t || y.i || '')); });
    if (g.eq) xs.push('equipo o Lobas: no se cobra');
    xs.push(ESTADO_GLOBO[g.estado] || '');
    return xs.join('\n');
  }
  /** Engancha el globo a un elemento (ratón y teclado). La página tiene un solo globo (#globo) que se mueve. */
  function conGlobo(doc, nodo, g) {
    nodo.setAttribute('tabindex', '0');
    if (!nodo.addEventListener) return;
    var ver = function () { pintarGlobo(doc, g, nodo); }, ocultar = function () { var b = doc.getElementById('globo'); if (b) b.hidden = true; };
    nodo.addEventListener('mouseenter', ver); nodo.addEventListener('focus', ver);
    nodo.addEventListener('mouseleave', ocultar); nodo.addEventListener('blur', ocultar);
  }
  /** Pinta la tarjeta del globo (solo textContent) y la pone junto al elemento, sin salirse de la ventana. */
  function pintarGlobo(doc, g, ancla) {
    var b = doc.getElementById('globo');
    if (!b) return null;
    vaciar(b);
    var cab = el(doc, 'div', 'gl-cab');
    var circ = el(doc, 'span', 'gl-el' + (g.el ? ' ' + g.el : ''));
    cab.appendChild(circ);
    var nm = el(doc, 'div', 'gl-nombre', g.nombre + (g.lugares ? ' (' + g.lugares + ')' : ''));
    cab.appendChild(nm);
    var est = el(doc, 'span', 'gl-estado e-' + g.estado, ESTADO_GLOBO[g.estado] || '');
    cab.appendChild(est);
    b.appendChild(cab);
    var sub = [g.tipo === 'Miembro' ? '' : g.tipo, g.el ? NOMBRE_EL[g.el] : '', g.anios].filter(Boolean);
    if (g.tipo === 'Miembro' || sub.length) {
      var s1 = el(doc, 'div', 'gl-sub');
      if (g.tipo === 'Miembro') { s1.appendChild(el(doc, 'span', 'ico-laurel')); s1.appendChild(el(doc, 'span', null, 'Miembro')); if (sub.length) s1.appendChild(el(doc, 'span', 'gl-sep', '·')); }
      if (sub.length) s1.appendChild(el(doc, 'span', null, sub.join(' · ')));
      b.appendChild(s1);
    }
    var seccion = function (titulo) { var sc = el(doc, 'div', 'gl-sec'); sc.appendChild(el(doc, 'div', 'gl-tit', titulo)); b.appendChild(sc); return sc; };
    // Olmo 23-nov: de quien no vino, primero sus reservas pasadas (¿primera falta o van varias?), para escribirle.
    if (g.hist) {
      var sh = seccion('Reservas pasadas');
      g.hist.res.forEach(function (t, k) { sh.appendChild(el(doc, 'div', k === 0 ? 'gl-hres' + (g.hist.alerta ? ' alerta' : '') : 'gl-linea', t)); });
      g.hist.filas.forEach(function (y) {
        var r = el(doc, 'div', 'gl-clase');
        r.appendChild(el(doc, 'span', 'gl-cuando', y.cuando));
        var dr = el(doc, 'span', 'gl-disc', y.clase + ' ');
        dr.appendChild(el(doc, 'span', 'gl-asis a-' + y.a, ASIS_HIST[y.a]));
        r.appendChild(dr);
        sh.appendChild(r);
      });
    }
    if (g.plan || g.saldo || g.vig) {
      var sp = seccion('Plan');
      if (g.plan) sp.appendChild(el(doc, 'div', 'gl-plan', g.plan));
      if (g.l != null) {
        var nums = el(doc, 'div', 'gl-nums');
        var n1 = el(doc, 'span', 'gl-num'); n1.appendChild(el(doc, 'b', null, String(g.l))); n1.appendChild(el(doc, 'span', null, ' sin programar')); nums.appendChild(n1);
        if (g.r) { var n2 = el(doc, 'span', 'gl-num'); n2.appendChild(el(doc, 'b', null, String(g.r))); n2.appendChild(el(doc, 'span', null, g.r === 1 ? ' reservada' : ' reservadas')); nums.appendChild(n2); }
        sp.appendChild(nums);
      } else if (g.saldo) sp.appendChild(el(doc, 'div', 'gl-linea', g.saldo));
      if (g.vig) sp.appendChild(el(doc, 'div', 'gl-linea', g.vig));
    }
    if (g.sigs) {
      var sg = seccion('Próximas clases');
      if (!g.sigs.length) sg.appendChild(el(doc, 'div', 'gl-vacio', 'Sin otras clases reservadas'));
      g.sigs.forEach(function (y) { var r = el(doc, 'div', 'gl-clase'); r.appendChild(el(doc, 'span', 'gl-cuando', y.cuando)); r.appendChild(el(doc, 'span', 'gl-disc', y.clase)); sg.appendChild(r); });
    }
    // Olmo 24-nov: después de las próximas, la anterior y si vino (de quien no vino ya salen todas arriba).
    if (g.ant && !g.hist) {
      var sa = seccion('Clase anterior'), ra = el(doc, 'div', 'gl-clase');
      ra.appendChild(el(doc, 'span', 'gl-cuando', g.ant.cuando));
      var da = el(doc, 'span', 'gl-disc', g.ant.clase + ' ');
      da.appendChild(el(doc, 'span', 'gl-asis a-' + g.ant.a, ASIS_HIST[g.ant.a]));
      ra.appendChild(da);
      sa.appendChild(ra);
    }
    if (g.temas.length || g.eq) {
      var st = seccion('Pendiente');
      g.temas.forEach(function (y) { var c = tiene(COLOR_TEMA, y.c) ? y.c : 'neutro'; st.appendChild(el(doc, 'div', 'gl-tema t-' + c, String(y.i || '•') + ' ' + String(y.t || ''))); });
      if (g.eq) st.appendChild(el(doc, 'div', 'gl-linea', 'Equipo o Lobas: no se cobra'));
    }
    if (g.ins.length) {
      var si = el(doc, 'div', 'gl-ins');
      g.ins.forEach(function (y) { si.appendChild(el(doc, 'span', 'gl-chip', String(y.t || y.i || ''))); });
      b.appendChild(si);
    }
    b.hidden = false;
    // Al lado del elemento (abajo, o arriba si no cabe), sin salirse de la ventana.
    if (ancla && typeof ancla.getBoundingClientRect === 'function' && b.style) {
      var r0 = ancla.getBoundingClientRect(), w = (doc.defaultView && doc.defaultView.innerWidth) || 1280, hgt = (doc.defaultView && doc.defaultView.innerHeight) || 800;
      var bw = b.offsetWidth || 300, bh = b.offsetHeight || 200;
      var left = Math.max(8, Math.min(r0.left, w - bw - 8)), top = r0.bottom + 8;
      if (top + bh > hgt - 8) top = Math.max(8, r0.top - bh - 8);
      b.style.left = Math.round(left) + 'px'; b.style.top = Math.round(top) + 'px';
    }
    return b;
  }
  /** La pastilla de una persona: verde con ✓ si ya llegó; con tema, el color de su tema más urgente y sus íconos. */
  function pastillaProxima(doc, x, ahora) {
    var f = x.f, m = marcasDe(f), t0 = m.t[0], color = t0 && tiene(COLOR_TEMA, t0.c) ? t0.c : 'neutro';
    var li = el(doc, 'li', 'falta' + (x.llego ? ' llego' : x.no ? ' no-vino' : '') + (m.t.length ? ' con-tema t-' + color : ''));
    // Círculo con el color de su elemento (como en la tablet y en «Por resolver»); al llegar, verde con ✓; si no vino, ✕.
    var mini = el(doc, 'span', 'mini' + (!x.llego && !x.no && m.p.el ? ' ' + m.p.el : ''), x.llego ? '✓' : x.no ? '✕' : String(f.iniciales || '?'));
    if (x.llego) ponerPunto(doc, mini, f.id);
    li.appendChild(mini);
    li.appendChild(nombreNodo(doc, String(f.nombre || 'Alumna') + (f.lugares >= 2 ? ' (' + f.lugares + ')' : ''), f.ficha, null));
    // Olmo 23-nov: miembro (laurel, como en la tablet) o paquete, y cuántas clases le quedan.
    var n = m.p.l != null ? String(m.p.l) : numSaldo(m.p.q);   // el número = las que le quedan SIN programar
    if (m.p.tipo === 'membresia' || n) {
      var pl = el(doc, 'span', 'px-plan' + (m.p.tipo ? ' ' + m.p.tipo : ''));
      if (m.p.tipo === 'membresia') pl.appendChild(el(doc, 'span', 'ico-laurel'));
      if (n) pl.appendChild(el(doc, 'span', 'px-saldo' + (m.p.r ? ' con-reservas' : ''), n + (m.p.r ? '+' + m.p.r : '')));
      li.appendChild(pl);
    }
    var iconos = m.t.map(function (y) { return String(y.i || '•'); }).concat(m.i.map(function (y) { return String(y.i || ''); })).join('');
    if (iconos) li.appendChild(el(doc, 'span', 'px-iconos', iconos));
    // Olmo 23-nov: si no vino, «Contactar» abre su chat en GHL (la bandeja ya buscando su celular).
    var lg = x.no ? ligaGHL(f.tel) : null;
    if (lg) {
      var a = el(doc, 'a', 'px-contactar', 'Contactar');
      a.href = lg; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.setAttribute('title', 'Abrir su chat en GHL para escribirle');
      li.appendChild(a);
    }
    // Globo al pasar el ratón (Olmo 23-nov: «rediseña para que no se vea tan feo y amontonado»): una tarjeta propia, por secciones.
    var dg = datosGlobo(f, m, x.llego ? 'llego' : x.no ? 'no' : 'falta', ahora);
    li.setAttribute('aria-label', textoGlobo(dg));
    conGlobo(doc, li, dg);
    return li;
  }
  /** Olmo 23-nov: todo el turno; las que ya pasaron, abajo (la que acaba de terminar primero) y en gris. */
  function ordenProximas(ps) {
    var ini = function (p) { var v = Date.parse(p.inicio || ''); return isFinite(v) ? v : 0; };
    var vivas = ps.filter(function (p) { return p.estado !== 'pasada'; }).sort(function (a, b) { return ini(a) - ini(b); });
    var pasadas = ps.filter(function (p) { return p.estado === 'pasada'; }).sort(function (a, b) { return ini(b) - ini(a); });
    return vivas.concat(pasadas);
  }
  // ------------------------------------------------------------------ coach con PIN que no ha abierto su página (Olmo 23-dic, docs/COACHES.md)
  // «Sin entrada registrada» y no «nunca ha entrado»: el registro empezó el 21-dic y la página, el 15.
  var SIN_ENTRADA = 'Sin entrada registrada a su página de clases';
  function leerSinPagina(v) {
    return Array.isArray(v) ? v.filter(function (x) { return x && x.clase && typeof x.coach === 'string' && x.coach.trim(); })
      .map(function (x) { return { clase: String(x.clase), coach: x.coach.trim().slice(0, 60) }; }) : null;
  }
  /** Quiénes dan esta clase y no tienen entrada registrada a su página, desde 10 min antes de la clase y hasta que termina. */
  function coachesSinPagina(p, sin, ahoraMs) {
    var i = Date.parse(p.inicio), f = Date.parse(p.fin);
    if (!isFinite(i) || ahoraMs < i - COACH_ANTES_MS || (isFinite(f) && ahoraMs > f)) return [];
    return (sin || []).filter(function (s) { return s.clase === p.id; }).map(function (s) { return s.coach; });
  }
  /** Los recuadros que tocan ahora: uno por coach al día (`vistas` = sus nombres), solo antes de que empiece su clase. */
  function recuadrosCoach(ps, sin, ahoraMs, vistas) {
    var ya = {}, out = [];
    (vistas || []).forEach(function (n) { ya[n] = 1; });
    (ps || []).slice().sort(function (a, b) { return Date.parse(a.inicio) - Date.parse(b.inicio); }).forEach(function (p) {
      if (ahoraMs >= Date.parse(p.inicio)) return;
      coachesSinPagina(p, sin, ahoraMs).forEach(function (n) {
        var w = n.split(/\s+/);
        if (ya[n]) return;
        ya[n] = 1;
        out.push({ id: 'coach|' + n, coach: n, tipo: 'coach', nombre: w[0], inicial: w.slice(1).join(' '), iniciales: (w[0].charAt(0) + (w[1] || '').charAt(0)).toUpperCase(),
          linea: 'da ' + claseCorta(p), extra: SIN_ENTRADA + '. Ya tiene PIN: pídele que entre.', elemento: '', market: false });
      });
    });
    return out;
  }
  function pintarProximas(doc, ps, ahora, sin) {
    var cont = doc.getElementById('proximas');
    vaciar(cont);
    doc.getElementById('sinProximas').hidden = !!ps.length;
    ordenProximas(ps).forEach(function (p) {
      var fs = Array.isArray(p.faltan) ? p.faltan : [], pasada = p.estado === 'pasada';
      var nv = (Array.isArray(p.noVinieron) ? p.noVinieron : []).length;
      // Ideas v3: ya empezó y falta gente → resaltado: llamarla, o a los 20 min Wix la deja en «No se presentó».
      var s = el(doc, 'section', 'proxima' + (pasada ? ' pasada' : p.empezo && fs.length ? ' empezo' : ''));
      var h = el(doc, 'h3'), lc = ligaClase(p), cl;
      // Olmo 23-nov: la clase abre en Wix sus reservas de hoy, como el subtítulo de «Por resolver».
      if (lc) {
        cl = el(doc, 'a', 'px-clase sub-liga', claseCorta(p));
        cl.href = lc; cl.target = '_blank'; cl.rel = 'noopener noreferrer';
        cl.setAttribute('title', 'Abrir en Wix las reservas de hoy de ' + (p.servicioNombre || p.disciplina || 'esta clase') + ' (ahí está «Canjear sesión»)');
      } else cl = el(doc, 'span', 'px-clase', claseCorta(p));
      if (p.coach) cl.appendChild(el(doc, 'small', null, ' · ' + p.coach));
      h.appendChild(cl);
      h.appendChild(el(doc, 'span', 'px-cuenta', (p.llegaron || 0) + ' de ' + (p.lugares || 0) + (pasada ? ' · terminó' : p.empezo ? ' · ya empezó' : '')));
      s.appendChild(h);
      coachesSinPagina(p, sin, ahora).forEach(function (n) {
        s.appendChild(el(doc, 'p', 'px-coach', n.split(/\s+/)[0] + ': sin entrada registrada a su página de clases. Ya tiene PIN: pídele que entre.'));
      });
      // Ya empezó: la línea va ARRIBA de los nombres (revisión 21-nov: los tapaba, justo cuando hay que llamarlas). Cuenta
      // lugares, como «2 de 6»: una invitada y el «Fitpass ×2» cuentan lo que son.
      var nf = lugaresFaltan(fs);
      var nvs = Array.isArray(p.noVinieron) ? p.noVinieron : [], nl = lugaresFaltan(nvs);
      var conLiga = nvs.some(function (f) { return f && ligaGHL(f.tel); }) ? ' · «Contactar» abre su chat en GHL' : '';
      if (pasada) s.appendChild(el(doc, 'p', nv ? 'px-novino' : 'listo', nv ? (nl === 1 ? 'No vino 1' : 'No vinieron ' + nl) + conLiga : 'Vinieron todas ✓'));
      else if (!fs.length && !nv) s.appendChild(el(doc, 'p', 'listo', 'Ya llegaron todas ✓'));
      else if (!fs.length) s.appendChild(el(doc, 'p', 'px-novino', (nl === 1 ? 'No se presentó 1' : 'No se presentaron ' + nl) + conLiga));
      else if (p.empezo) s.appendChild(el(doc, 'p', 'px-empezo', 'Ya empezó: ' + (nf === 1 ? 'falta 1' : 'faltan ' + nf) + ' · a los 20 min Wix las marca «No se presentó»'));
      var xs = personasProxima(p);
      if (xs.length) {
        var ul = el(doc, 'ul', 'faltan');
        xs.forEach(function (x) { ul.appendChild(pastillaProxima(doc, x, ahora)); });
        s.appendChild(ul);
      }
      cont.appendChild(s);
    });
  }
  /** Los temas (`m`) que esta respuesta no trae (otra instancia, o la lectura por la señal) se conservan de la anterior del
   *  mismo día; si las dos traen, gana la de sello `s` más nuevo (revisión 23-nov: con dos instancias, una pastilla ya
   *  resuelta no salta de color cada 30 s). Así una pastilla no pierde su color entre sondeos. */
  function conMarcasPrevias(ps, previas) {
    var vistas = {}, hist = {}, ants = {};
    var sello = function (m) { var t = m && typeof m.s === 'string' ? Date.parse(m.s) : NaN; return isFinite(t) ? t : 0; };
    (previas || []).forEach(function (p) {
      [].concat(p.faltan || [], p.yaLlegaron || [], p.noVinieron || []).forEach(function (f) { if (f && f.id && f.m) vistas[f.id] = f.m; if (f && f.id && f.u) ants[f.id] = f.u; });
      (p.noVinieron || []).forEach(function (f) { if (f && f.id && f.h) hist[f.id] = f.h; });
    });
    // Su historial (quien no vino) que esta respuesta no trae (otra instancia aún no lo lee) se conserva del sondeo anterior.
    (ps || []).forEach(function (p) {
      // Con dos instancias, gana la lectura más nueva (`s`), como los temas: el globo no salta entre una y otra.
      (p.noVinieron || []).forEach(function (f) { if (f && f.id && tiene(hist, f.id) && (f.h === undefined || sello(hist[f.id]) > sello(f.h))) f.h = hist[f.id]; });
    });
    (ps || []).forEach(function (p) {
      [].concat(p.faltan || [], p.yaLlegaron || [], p.noVinieron || []).forEach(function (f) {
        if (f && f.id && f.u === undefined && tiene(ants, f.id)) f.u = ants[f.id];   // su clase anterior (24-nov), igual
        if (!f || !f.id || !tiene(vistas, f.id)) return;
        if (f.m === undefined || sello(vistas[f.id]) > sello(f.m)) f.m = vistas[f.id];
      });
    });
    return ps;
  }

  // ------------------------------------------------------------------ lista de espera (Olmo 16-dic; docs/MOSTRADOR.md)
  // El servidor dice a quién le toca (`paso`); aquí solo se pinta y se manda lo que recepción marca. Nada le escribe a la clienta.
  var CALENDARIO_WIX = 'https://manage.wix.com/dashboard/' + SITIO_WIX + '/bookings/calendar';
  var PASOS_ESPERA = { toca: 1, espera: 1, avisada: 1, 'sin-respuesta': 1, escribiendo: 1, ocupado: 1, agregada: 1, 'sin-ver': 1, 'no-pudo': 1, dentro: 1 };
  /** Las clases del servidor, validadas (lo que no cuadre no se pinta). null = la respuesta no trae lista. */
  function leerClasesEspera(v) {
    if (!Array.isArray(v)) return null;
    return v.filter(function (c) { return c && typeof c.id === 'string' && isFinite(Date.parse(c.inicio)) && Array.isArray(c.espera); }).map(function (c) {
      return { id: c.id, disciplina: String(c.disciplina || 'Clase').slice(0, 60), inicio: c.inicio, coach: c.coach ? String(c.coach).slice(0, 60) : '', cupo: entero(c.cupo), libres: entero(c.libres),
        espera: c.espera.filter(function (p) { return p && typeof p.id === 'string' && tiene(PASOS_ESPERA, p.paso); }) };
    }).filter(function (c) { return c.espera.length; });
  }
  function haceMin(iso, ahora) {
    var m = Math.floor((ahora - Date.parse(iso)) / 60000);
    if (!isFinite(m)) return '';
    return m < 1 ? 'hace un momento' : m < 60 ? 'hace ' + m + ' min' : 'hace ' + Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }
  /** Hay algo que hacer ya: a alguien le toca, o lleva 30 min avisada sin contestar. */
  function pideAtencion(p) { return p.paso === 'toca' || p.paso === 'sin-respuesta'; }
  function tocaEn(c) { return c.espera.some(pideAtencion); }
  function faltaLugar(p) { return entero(p.hay) > 0 && p.lugares > p.hay; }
  /** Las que tienen lugar para alguien, primero; luego, por hora. La que ya empezó sale sola. */
  function ordenEspera(cs, ahora) {
    return cs.filter(function (c) { return Date.parse(c.inicio) > ahora; }).sort(function (a, b) { return (tocaEn(b) - tocaEn(a)) || (Date.parse(a.inicio) - Date.parse(b.inicio)); });
  }
  function textoPaso(p, c, ahora) {
    var a = hora(p.en), t;
    if (p.paso === 'toca') t = 'Le toca.' + (p.en ? ' Abrieron su chat a las ' + a + ' y no se marcó nada.' : '');
    else if (p.paso === 'escribiendo') t = 'Le están escribiendo desde las ' + a + '. Al terminar, marca qué pasó.';
    else if (p.paso === 'sin-respuesta') t = 'Le avisaron ' + haceMin(p.en, ahora) + ' y sigue sin marcarse su respuesta. Si no contesta, marca «No pudo» y le toca a la siguiente.';
    else if (p.paso === 'avisada') t = 'Ya le avisaron a las ' + a + ' · ' + haceMin(p.en, ahora) + '. Falta su respuesta.';
    else if (p.paso === 'ocupado') t = 'Le avisaron a las ' + a + ', pero ya no hay lugar para ella.';
    else if (p.paso === 'agregada') t = 'La agregaron a las ' + a + '. Falta que Wix la muestre en la clase.';
    else if (p.paso === 'sin-ver') t = 'La marcaron agregada a las ' + a + ', pero Wix no la muestra en la clase. Revísala.';
    else if (p.paso === 'no-pudo') t = 'No pudo · ' + a;
    else if (p.paso === 'dentro') t = '✓ Ya está en la clase';
    else t = 'En espera desde ' + cuandoClase(Date.parse(p.desde), ahora);
    if (faltaLugar(p)) t += ' Pide ' + p.lugares + ' lugares y para ella hay ' + p.hay + '.';
    else if (p.lugares > 1 && p.paso !== 'dentro' && p.paso !== 'no-pudo') t += (/\.$/.test(t) ? ' Pide ' : ' · pide ') + p.lugares + ' lugares';
    if (p.wix && p.paso !== 'dentro') t += (/\.$/.test(t) ? '' : '.') + ' Wix se lo está ofreciendo ahora.';
    return t;
  }
  var BOTONES_ESPERA = { toca: ['avisada', 'agregada', 'no-pudo'], escribiendo: ['avisada', 'agregada', 'no-pudo'], avisada: ['agregada', 'no-pudo', 'pendiente'], 'sin-respuesta': ['agregada', 'no-pudo', 'avisada'], ocupado: ['no-pudo', 'pendiente'], agregada: ['pendiente'], 'sin-ver': ['pendiente'], 'no-pudo': ['pendiente'], dentro: [], espera: [] };
  var TEXTO_ESPERA = { avisada: 'Ya le avisé', agregada: 'La agregué', 'no-pudo': 'No pudo', pendiente: 'Corregir', escribiendo: 'Le están escribiendo' };
  /** `est` = { clases, leido (ms), falla } o null; `envios` = id → { e, texto, enCurso }; `marcar(persona, e)`. */
  function pintarEspera(doc, est, ahora, envios, marcar) {
    var sec = doc.getElementById('secEspera');
    if (!sec) return;
    var cs = ordenEspera((est && est.clases) || [], ahora), nota = doc.getElementById('notaEspera'), cont = doc.getElementById('clasesEspera');
    var act = doc.activeElement, foco = act && act.claveEspera, nodos = {}, acento = false;
    var txt = !est || !est.falla ? '' : est.leido ? 'No se pudo actualizar. Esto es de las ' + hora(new Date(est.leido).toISOString()) + '; se vuelve a intentar sola.' : 'No se pudo leer la lista de espera. Se vuelve a intentar sola.';
    var fueron = ((est && est.fueron) || []).map(function (f) { return f.texto; }).join(' ');
    nota.textContent = [txt, fueron].filter(Boolean).join(' '); nota.hidden = !nota.textContent; nota.className = 'le-nota' + (txt ? ' mal' : '');
    sec.hidden = !cs.length && nota.hidden;
    vaciar(cont);
    var clave = function (n, k) { n.claveEspera = k; nodos[k] = n; return n; };
    cs.forEach(function (c) {
      var toca = tocaEn(c), ini = Date.parse(c.inicio), min = Math.ceil((ini - ahora) / 60000), art = el(doc, 'article', 'le-clase' + (toca ? ' toca' : ''));
      if (toca) art.appendChild(el(doc, 'p', 'le-kicker', !c.espera.some(function (p) { return p.paso === 'toca'; }) ? 'Sin respuesta' : c.libres === 1 ? 'Hay un lugar libre' : 'Hay ' + c.libres + ' lugares libres'));
      var cab = el(doc, 'div', 'le-cab'), h = el(doc, 'h3', 'le-tit', c.disciplina.replace(/^Pilates\s+/i, '') + ' · ');
      var cu = cuandoClase(ini, ahora), hh = hora(c.inicio);   // «hoy » en cursiva y la hora en Jost (en la serif, 11:10 se lee II:IO)
      h.appendChild(el(doc, 'i', null, cu.slice(0, cu.length - hh.length))); h.appendChild(el(doc, 'span', 'le-hora', hh));
      cab.appendChild(h);
      var d = el(doc, 'p', 'le-datos');
      if (c.cupo !== null && c.libres !== null) { d.appendChild(el(doc, 'b', null, (c.cupo - c.libres) + ' de ' + c.cupo)); d.appendChild(el(doc, 'span', null, ' ocupados')); }
      else d.appendChild(el(doc, 'span', null, 'No se pudo leer el cupo: revísalo en Wix'));
      if (min <= 180) { d.appendChild(el(doc, 'span', null, ' · empieza en ')); d.appendChild(el(doc, 'b', null, min < 60 ? min + ' min' : Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : ''))); }
      cab.appendChild(d); art.appendChild(cab);
      var ul = el(doc, 'ol', 'le-lista');
      c.espera.forEach(function (p) {
        var env = envios && tiene(envios, p.id) ? envios[p.id] : null, bs = BOTONES_ESPERA[p.paso], nombre = String(p.nombre || 'Alumna');
        var li = el(doc, 'li', 'le-fila' + (pideAtencion(p) ? ' le-toca' : '') + (p.paso === 'no-pudo' ? ' le-cerrada' : '') + (bs.length ? ' con-btns' : ''));
        li.appendChild(el(doc, 'span', 'le-num', p.lugar));
        var q = el(doc, 'div', 'le-quien');
        q.appendChild(clave(nombreNodo(doc, nombre, p.ficha, 'le-nombre'), p.id + '|ficha'));
        q.appendChild(el(doc, 'span', 'le-paso' + (p.paso === 'ocupado' || p.paso === 'sin-ver' || faltaLugar(p) ? ' ojo' : p.paso === 'dentro' ? ' bien' : ''), textoPaso(p, c, ahora)));
        if (env && !env.enCurso) q.appendChild(el(doc, 'span', 'le-paso ojo', env.texto));
        li.appendChild(q);
        if (bs.length) {
          var g = el(doc, 'div', 'le-btns'), lg = pideAtencion(p) || p.paso === 'escribiendo' || p.paso === 'avisada' || p.paso === 'ocupado' ? ligaGHL(p.tel) : null;
          var liga = function (texto, url, cls, titulo, k, alPicar) {
            var a = clave(el(doc, 'a', 'le-btn ' + cls, texto), p.id + '|' + k);
            a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('title', titulo); g.appendChild(a);
            if (alPicar && a.addEventListener) a.addEventListener('click', function () { if (marcar) marcar(p, alPicar); });   // la otra compu ve que ya le están escribiendo
          };
          if (lg) { liga(p.paso === 'toca' ? 'Escribirle ↗' : 'Su chat ↗', lg, p.paso === 'toca' && !acento ? 'acento' : 'liga', 'Abre su chat en GHL: tú le escribes', 'chat', p.paso === 'toca' ? 'escribiendo' : null); if (p.paso === 'toca') acento = true; }
          if (p.paso === 'avisada' || p.paso === 'sin-respuesta' || p.paso === 'sin-ver') liga('Agregarla en Wix ↗', CALENDARIO_WIX, 'liga', 'Abre el calendario de Wix: en su clase, agrégala como participante y usa el plan del cliente', 'wix');
          bs.forEach(function (e) {
            var b = clave(el(doc, 'button', 'le-btn' + (e === 'pendiente' ? ' liga' : (p.paso === 'toca' || p.paso === 'escribiendo' ? e === 'avisada' : e === 'agregada') ? ' pri' : ''), env && env.enCurso && env.e === e ? 'Guardando…' : p.paso === 'sin-respuesta' && e === 'avisada' ? 'Le volví a escribir' : TEXTO_ESPERA[e]), p.id + '|' + e);
            b.type = 'button'; b.disabled = !!(env && env.enCurso);
            b.setAttribute('aria-label', TEXTO_ESPERA[e] + ': ' + nombre);
            if (b.addEventListener) b.addEventListener('click', function () { if (marcar) marcar(p, e); });
            g.appendChild(b);
          });
          li.appendChild(g);
        }
        ul.appendChild(li);
      });
      art.appendChild(ul); cont.appendChild(art);
    });
    if (foco) {   // el repintado no tira el foco del teclado: al mismo botón o, si ya no está, al nombre
      var n = nodos[foco] && !nodos[foco].disabled ? nodos[foco] : nodos[String(foco).split('|')[0] + '|ficha'];
      if (n && n.focus) try { n.focus({ preventScroll: true }); } catch (_) { /* sin foco */ }
    }
  }
  /** Quién pide atención AHORA y no se había avisado en esta pantalla. `vistas` (clave → 0 = le toca; ms = desde cuándo dejó de
   *  tocarle) se actualiza aquí: si el lugar se ocupó 2 min o más y se vuelve a liberar, se avisa otra vez. */
  function nuevasEspera(cs, vistas, ahora) {
    var out = [], hay = {}, k;
    ordenEspera(cs, ahora).forEach(function (c) { c.espera.forEach(function (p) {
      if (!pideAtencion(p)) return;
      var q = p.id + '|' + p.n + '|' + p.paso;
      hay[q] = 1;
      if (!tiene(vistas, q) || (vistas[q] && ahora - vistas[q] >= 120000)) out.push({ clase: c, persona: p, clave: q });
      vistas[q] = 0;
    }); });
    for (k in vistas) if (tiene(vistas, k) && !hay[k] && !vistas[k]) vistas[k] = ahora;
    return out;
  }
  function avisoEspera(xs, ahora) {
    var x = xs[0], mas = xs.length - 1;
    return { titulo: (x.persona.paso === 'toca' ? 'Hay lugar en ' : 'Sin respuesta para ') + x.clase.disciplina.replace(/^Pilates\s+/i, '') + ' ' + cuandoClase(Date.parse(x.clase.inicio), ahora),
      cuerpo: (x.persona.paso === 'toca' ? 'Le toca a ' : 'No se ha marcado la respuesta de ') + nombreCorto(x.persona.nombre) + (mas ? ' (y ' + mas + ' más)' : '') + '. Escríbele y márcala en el Mostrador.', tag: TAG_ESPERA, fija: true };
  }

  // ------------------------------------------------------------------ clases sin canjear (Olmo 22-dic, sinCanjear.js)
  // Una clase sale de aquí cuando Wix dice que ya está pagada o canjeada, no con el tiempo. El servidor dice qué hacer (`que`);
  // aquí se pinta, se abre Wix o su chat y se manda «No se cobra» (con motivo y quién). Nada canjea ni cobra desde esta pantalla.
  var GRUPOS_SC = { resolver: 1, antes: 1, guardada: 1, 'no-se-cobra': 1 }, QUE_SC = { invitada: 1, canjear: 1, pausa: 1, empieza: 1, renueva: 1, 'otra-ficha': 1, cobrar: 1 };
  var MOTIVOS_SC = { cortesia: 'Cortesía', 'pago-fuera': 'Pagó por fuera' }, TOPE_SC = 4, RE_YMD = /^\d{4}-\d{2}-\d{2}$/;
  /** Las filas del servidor, validadas (lo que no cuadre no se pinta). null = la respuesta no trae lista. */
  function leerSinCanjear(v) {
    if (!Array.isArray(v)) return null;
    return v.filter(function (f) { return f && typeof f.id === 'string' && isFinite(Date.parse(f.inicio)) && tiene(GRUPOS_SC, f.grupo) && (f.grupo === 'no-se-cobra' || tiene(QUE_SC, f.que)); });
  }
  function fechaLargaSc(ymd) {
    if (!RE_YMD.test(String(ymd || ''))) return '';
    try { return new Date(ymd + 'T12:00:00Z').toLocaleDateString('es-MX', { timeZone: 'UTC', day: 'numeric', month: 'long' }); } catch (_) { return ymd; }
  }
  /** Qué hacer con ella: { t: la instrucción, d: el detalle }. */
  function textoSinCanjear(f, ahora) {
    var plan = String(f.plan || 'su plan').slice(0, 60), el_ = fechaLargaSc(f.el), t, d = [], hoy = diaDe(ahora);
    if (f.grupo === 'no-se-cobra') return { t: (tiene(MOTIVOS_SC, f.motivo) ? MOTIVOS_SC[f.motivo] : 'No se cobra'), d: 'Lo marcó ' + String(f.quien || 'recepción').slice(0, 40) + (isFinite(Date.parse(f.marcada)) ? ', ' + cuandoClase(Date.parse(f.marcada), ahora) : '') };
    if (f.que === 'canjear') {
      t = 'Canjear con ' + plan;
      if (entero(f.faltan)) t = 'Canjear ' + (entero(f.alcanza) || 1) + ' con ' + plan + ' y cobrar ' + f.faltan;
      if (f.despues) { t += ' o cobrar'; d.push('empezó su plan después de esta clase'); }
      if (f.sinSaldo) d.push('no se pudo leer cuántas clases le quedan');
      else if (entero(f.quedan) !== null && plan !== 'su clase muestra') d.push(f.quedan === 1 ? 'le queda 1' : 'le quedan ' + f.quedan);
      if (f.vence && f.urge) d.push(f.dias <= 0 ? 'vence hoy' : f.dias === 1 ? 'vence mañana' : 'vence el ' + fechaLargaSc(f.vence));
    } else if (f.que === 'pausa') {
      if (f.grupo === 'guardada') { t = 'Canjear el ' + el_; d.push('ese día regresa su plan ' + plan); }
      else if (el_ && f.el <= hoy) { t = 'Reanudar su plan y canjear'; d.push(plan + ' regresaba el ' + el_ + ' y sigue en pausa'); }
      else if (f.sinFecha) { t = 'Revisar cuándo regresa su plan'; d.push(plan + ' está en pausa; no se pudo leer la fecha'); }
      else { t = 'Preguntarle cuándo regresa'; d.push(plan + ' está en pausa y no tiene fecha'); }
    } else if (f.que === 'empieza' || f.que === 'renueva') {
      var emp = f.que === 'empieza';
      if (f.grupo === 'guardada') { t = 'Canjear el ' + el_; d.push('ese día ' + (emp ? 'empieza' : 'se renueva') + ' su plan ' + plan); }
      else { t = 'Canjear con ' + plan; d.push(f.el === hoy ? (emp ? 'su plan empieza hoy' : 'su plan se renueva hoy') : 'su plan debía empezar el ' + el_); }
    }
    else if (f.que === 'otra-ficha') { t = 'Canjear con ' + plan; d.push('su plan está en otra ficha con el mismo correo'); if (f.sinSaldo) d.push('no se pudo leer cuántas clases le quedan'); }
    else if (f.que === 'invitada') { t = '¿Regalo o cobro?'; d.push('es el lugar de su invitada: el suyo ya está pagado'); }
    else if (f.porque === 'ya-termino') { t = 'Revisar antes de cobrar'; d.push('ese día tenía ' + plan + (f.vence ? ', que terminó el ' + fechaLargaSc(f.vence) : '')); }
    else { t = f.sinRevisar ? 'Revisar antes de cobrar' : 'Cobrar la clase'; if (!f.sinRevisar || f.porque !== 'sin-plan') d.push(f.porque === 'sin-clases' ? 'ya usó todas las de ' + plan : f.porque === 'no-incluye' ? plan + ' no incluye esta clase' : f.porque === 'vence-antes' ? plan + ' se acaba antes de esta clase' : 'no tiene plan');
      if (f.sinRevisar) d.push('no se pudo revisar si tenía otro plan'); }
    if (f.parcial) d.push('ya pagó una parte');
    if (entero(f.lugares) > 1) d.push(f.lugares + ' lugares');
    return { t: t, d: d.join(' · ') };
  }
  function cuentaSinCanjear(fs) {
    var c = { resolver: 0, antes: 0, guardada: 0, 'no-se-cobra': 0, tarde: 0 };
    (fs || []).forEach(function (f) { c[f.grupo]++; if (f.tarde) c.tarde++; });
    return c;
  }
  /** `est` = { filas, leido, falla } o null; `ui` = { plegada, abierto: grupo → 1, envios: id → { enCurso, texto } }; `manos` = { marcar(f), corregir(f), aWix(), repinta() }. */
  function pintarSinCanjear(doc, est, ahora, ui, manos) {
    var sec = doc.getElementById('secSinCanjear'), chip = doc.getElementById('chipSinCanjear');
    if (!sec) return;
    sec.hidden = !est; if (chip) chip.hidden = !est || !est.leido;
    if (!est) return;
    var fs = est.filas || [], c = cuentaSinCanjear(fs), cont = doc.getElementById('gruposSinCanjear'), nota = doc.getElementById('notaSinCanjear'), num = doc.getElementById('numSinCanjear');
    var act = doc.activeElement, foco = act && act.claveSc, nodos = {}, acento = false;
    var clave = function (n, k) { n.claveSc = k; nodos[k] = n; return n; };
    if (chip) {
      chip.className = 'chip-btn sc-chip' + (c.tarde ? ' tarde' : ''); chip.textContent = c.resolver ? 'Sin canjear: ' + c.resolver : c.antes || c.guardada ? 'Canjes al día' : 'Todo canjeado';
      chip.setAttribute('aria-label', (c.resolver ? c.resolver + (c.resolver === 1 ? ' clase' : ' clases') + ' sin canjear' + (c.tarde ? ', ' + c.tarde + ' con más de un día' : '') : chip.textContent) + '. Ir a la sección');
    }
    vaciar(num);
    if (est.leido) {
      if (c.resolver) { num.appendChild(el(doc, 'span', null, c.resolver === 1 ? 'queda' : 'quedan')); num.appendChild(el(doc, 'b', c.tarde ? 'tarde' : null, c.resolver)); }
      else num.appendChild(el(doc, 'span', null, 'todo al día'));
    }
    nota.textContent = !est.falla ? '' : est.leido ? 'No se pudo actualizar. Esto es de las ' + hora(new Date(est.leido).toISOString()) + '; se vuelve a intentar sola.' : 'No se pudo leer qué clases faltan por canjear. Se vuelve a intentar sola.';
    nota.hidden = !nota.textContent; nota.className = 'le-nota' + (est.falla ? ' mal' : '');
    // «Ocultar» (Olmo 22-dic): se guardan las tarjetas; el título, cuántas quedan y el aviso de falla se siguen viendo.
    var pliega = doc.getElementById('btnSinCanjear'), plegada = !!(ui.plegada && fs.length);
    cont.hidden = plegada;
    if (pliega) { pliega.hidden = !fs.length; pliega.textContent = plegada ? 'Ver' : 'Ocultar'; pliega.setAttribute('aria-expanded', plegada ? 'false' : 'true'); pliega.setAttribute('aria-label', (plegada ? 'Ver' : 'Ocultar') + ' las clases sin canjear'); }
    vaciar(cont); ui.nodos = nodos;
    // Salió a Wix a resolver esta clase (clic normal o con la rueda): al volver se pide fresca hasta que se quite.
    var alSalir = function (n, f) { if (n.addEventListener) ['click', 'auxclick'].forEach(function (e) { n.addEventListener(e, function () { if (manos) manos.aWix(f); }); }); };
    var fila = function (f) {
      var x = textoSinCanjear(f, ahora), nombre = String(f.nombre || 'Alumna').slice(0, 80), env = ui.envios && tiene(ui.envios, f.id) ? ui.envios[f.id] : null;
      var li = el(doc, 'li', 'sc-fila'), q = el(doc, 'div', 'sc-quien'), g = el(doc, 'div', 'le-btns');
      var nom = clave(nombreNodo(doc, nombre, f.ficha, 'le-nombre'), f.id + '|ficha'); if (f.ficha) alSalir(nom, f); q.appendChild(nom);
      q.appendChild(el(doc, 'span', 'le-paso', String(f.disciplina || 'Clase').replace(/^Pilates\s+/i, '').slice(0, 40) + ' · ' + cuandoClase(Date.parse(f.inicio), ahora)));
      li.appendChild(q);
      var h = el(doc, 'div', 'sc-que'); h.appendChild(el(doc, 'b', null, x.t)); if (x.d) h.appendChild(el(doc, 'span', 'le-paso' + (f.urge && f.que === 'canjear' ? ' ojo' : ''), x.d.charAt(0).toUpperCase() + x.d.slice(1)));
      if (env && !env.enCurso && env.texto) h.appendChild(el(doc, 'span', 'le-paso ojo', env.texto));
      li.appendChild(h);
      var liga = function (texto, url, cls, titulo, k, wix) {
        if (!url) return;
        var a = clave(el(doc, 'a', 'le-btn ' + cls, texto), f.id + '|' + k);
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('title', titulo); a.setAttribute('aria-label', texto.replace(' ↗', '') + ': ' + nombre + ' (abre otra pestaña)');
        if (wix) alSalir(a, f);
        g.appendChild(a);
      };
      var suya = { nombre: nombre, detalle: { ficha: f.ficha } }, reservas = ligaDe({ destino: 'canjear' }, suya), chat = ligaGHL(f.tel);
      if (f.grupo !== 'no-se-cobra' && f.grupo !== 'guardada') {
        // Un solo botón fuerte en toda la sección (el de la primera que se puede canjear); los demás, con contorno.
        var fuerte = function () { if (acento || f.grupo !== 'resolver') return ''; acento = true; return 'acento'; };
        if (f.que === 'canjear' || f.que === 'empieza' || f.que === 'renueva') liga('Canjear en Wix ↗', reservas, fuerte(), 'Sus reservas en Wix: ' + DESTINOS.canjear, 'wix', true);
        else if (f.que === 'otra-ficha') { liga('Ver su otra ficha ↗', RE_FICHA.test(String(f.otra || '')) ? f.otra : null, '', 'La ficha donde está su plan', 'otra', true); liga('Reserva ↗', reservas, 'liga', 'Sus reservas en Wix', 'wix', true); }
        else if (f.que === 'pausa' && f.el) liga('Ver su plan ↗', ligaDe({ destino: 'suscripciones' }, suya), '', 'Sus suscripciones en Wix', 'plan', true);
        else if (f.porque === 'ya-termino') { liga('Ver su plan ↗', ligaDe({ destino: 'suscripciones' }, suya), '', 'Sus suscripciones en Wix', 'plan', true); liga('Cobrar ↗', reservas, 'liga', 'Sus reservas en Wix: ' + DESTINOS.cobrar, 'wix', true); }
        else { liga('Su chat ↗', chat, '', 'Abre su chat en GHL: tú le escribes', 'chat'); liga('Cobrar ↗', reservas, chat ? 'liga' : '', 'Sus reservas en Wix: ' + DESTINOS.cobrar, 'wix', true); }
      }
      if (f.grupo === 'guardada') liga('Ver su plan ↗', ligaDe({ destino: 'suscripciones' }, suya), 'liga', 'Sus suscripciones en Wix', 'plan', true);
      var no = f.grupo === 'no-se-cobra', b = clave(el(doc, 'button', 'le-btn liga', env && env.enCurso ? env.visto || 'Guardando…' : no ? 'Corregir' : 'No se cobra'), f.id + '|no');
      b.type = 'button'; b.disabled = !!(env && env.enCurso); b.setAttribute('aria-label', (no ? 'Corregir: ' : 'No se cobra: ') + nombre);
      if (b.addEventListener) b.addEventListener('click', function () { if (manos) (no ? manos.corregir : manos.marcar)(f); });
      g.appendChild(b); li.appendChild(g);
      return li;
    };
    var de = function (g) { return fs.filter(function (f) { return f.grupo === g; }); };
    var interruptor = function (caja, k, abierto, texto) {
      var b = clave(el(doc, 'button', 'le-btn liga sc-mas', texto), 'g|' + k); b.type = 'button'; b.setAttribute('aria-expanded', abierto ? 'true' : 'false');
      if (b.addEventListener) b.addEventListener('click', function () { if (abierto) delete ui.abierto[k]; else ui.abierto[k] = 1; if (manos) manos.repinta(); });
      caja.appendChild(b);
    };
    var tarjeta = function (g, cls, titulo, cursiva) {
      var xs = de(g), abierto = tiene(ui.abierto, g), dobla = xs.length > TOPE_SC + 1; if (!xs.length) return;   // por una sola no vale la pena esconder
      var art = el(doc, 'article', 'le-clase sc-caja ' + cls), h = el(doc, 'h3', 'le-tit', titulo), ul = el(doc, 'ul', 'le-lista');
      h.appendChild(el(doc, 'i', null, cursiva)); if (g === 'antes') h.appendChild(el(doc, 'span', 'sc-n', xs.length)); art.appendChild(h);
      (abierto || !dobla ? xs : xs.slice(0, TOPE_SC)).forEach(function (f) { ul.appendChild(fila(f)); }); art.appendChild(ul);
      if (dobla) interruptor(art, g, abierto, abierto ? 'Ver menos' : 'Ver las ' + xs.length);
      cont.appendChild(art);
    };
    tarjeta('resolver', 'sc-ya', 'Ya vinieron, ', 'falta canjear');
    tarjeta('antes', '', 'Arréglalas ', 'antes de que lleguen');
    var pie = el(doc, 'div', 'sc-pie'), hay = false;
    [['guardada', 'Esperan a su plan'], ['no-se-cobra', 'No se cobran']].forEach(function (p) {
      var xs = de(p[0]), abierto = tiene(ui.abierto, p[0]); if (!xs.length) return;
      hay = true; interruptor(pie, p[0], abierto, p[1] + ' (' + xs.length + ')' + (abierto ? ' · ocultar' : ''));
      if (abierto) { var ul = el(doc, 'ul', 'le-lista le-clase sc-caja'); xs.forEach(function (f) { ul.appendChild(fila(f)); }); pie.appendChild(ul); }
    });
    if (hay) cont.appendChild(pie);
    if (foco) {   // el repintado no tira el foco del teclado: al mismo botón o, si ya no está, al nombre
      var n = nodos[foco] && !nodos[foco].disabled ? nodos[foco] : nodos[String(foco).split('|')[0] + '|ficha'] || doc.getElementById('tSinCanjear');
      if (n && n.focus) try { n.focus({ preventScroll: true }); } catch (_) { /* sin foco */ }
    }
  }

  // ------------------------------------------------------------------ bajas y cambios (O6, 29-dic, docs/MOSTRADOR.md)
  // Lo que la página de bajas avisa en Slack y le toca a recepción. El motivo de la baja nunca llega aquí: el servidor no lo manda.
  var QUE_BJ = { confirmar: 1, cancelar: 1, verificar: 1, preguntar: 1, pausar: 1, reanudar: 1, 'avisar-regreso': 1, cambio: 1, opciones: 1, 'sin-encuesta': 1, 'cobro-doble': 1, reembolso: 1 };
  var EN_WIX_BJ = { cancelar: 1, verificar: 1, pausar: 1, reanudar: 1, cambio: 1, 'cobro-doble': 1, reembolso: 1 }, TOPE_BJ = 4;
  function leerBajas(v) {
    if (!Array.isArray(v)) return null;
    return v.filter(function (f) { return f && /^b[0-9a-f]{20}$/.test(String(f.id)) && typeof f.n === 'number' && tiene(QUE_BJ, f.que) && (f.grupo === 'abierta' || f.grupo === 'cerrada'); });
  }
  /** Cómo se llama cerrarla a mano; '' = se cierra sola cuando Wix muestra que ya se hizo. */
  function manoBaja(f) { return f.mano === 'listo' ? 'Ya quedó' : f.mano === 'ya-no' ? (f.que === 'preguntar' ? 'Se queda' : 'Ya no quiere') : ''; }
  /** Qué hacer con ella: { t: la instrucción, d: qué pasó, u: el plazo (en su línea; en rojo si urge) }. */
  function textoBaja(f, ahora) {
    var plan = String(f.plan || 'su plan').slice(0, 60), el_ = fechaLargaSc(f.el), hasta = fechaLargaSc(f.hasta), nuevo = f.nuevo ? String(f.nuevo).slice(0, 60) : 'un plan más chico', t, d = [], u = [];
    // Su renovación no se cobró y su periodo ya terminó: en Wix se cancela de inmediato (29-dic).
    var antes = !hasta ? '' : f.inmediata ? 'su periodo terminó el ' + hasta + ' y su renovación no se cobró' : f.paso ? 'su periodo terminó el ' + hasta + ' y sigue activa' : 'hazlo antes del ' + hasta + ', que se cobra otra vez';
    if (f.grupo === 'cerrada') return { t: f.marca === 'ya-no' ? (f.que === 'preguntar' ? 'Se queda' : 'Ya no quiere') : 'Ya quedó', d: plan + ' · lo marcó ' + String(f.quien || 'recepción').slice(0, 40) + (isFinite(Date.parse(f.marcada)) ? ', ' + cuandoClase(Date.parse(f.marcada), ahora) : '') };
    if (f.que === 'confirmar') {
      t = 'Confírmale su baja por ' + (f.porCorreo ? 'correo' : 'WhatsApp'); d.push('recepción canceló ' + plan + ' a mano');
      if (hasta) d.push(f.termino ? 'terminó el ' + hasta : 'conserva sus clases hasta el ' + hasta);
    } else if (f.que === 'cancelar') {
      t = 'Cancelar en Wix ' + (f.inmediata ? 'de inmediato' : 'al final del periodo');
      d.push('pidió cancelar ' + plan);
      if (f.fallo) d.push('la cancelación automática falló');
      if (f.cargo === 'incompleto') { d.push('pagó parte de un cargo que ya no se cobra'); d.push('revisa si se le reembolsa'); } else if (f.cargo === 'pagado') d.push('su cargo ya está pagado');
      if (f.inmediata) d.push('si tiene clases reservadas, revísalas con ella: Wix no las cancela solo');
      if (antes) u.push(antes);
      if (f.fallo) u.push('si ya no quiere cancelar, avísale a Olmo hoy');
    } else if (f.que === 'verificar') { t = 'Revisar en Wix si ya quedó cancelada'; d.push('la baja de ' + plan + ' se mandó y todavía no aparece'); d.push('no la canceles otra vez'); }
    else if (f.que === 'preguntar') {
      t = 'Preguntarle si cancela o se queda';
      d.push(f.porque === 'sin-pagar' ? 'pidió cancelar ' + plan + ' cuando había un cargo que ya no se cobra' : 'pidió cancelar ' + plan + ' y después eligió quedarse o pausar'); if (antes) u.push(antes);
    } else if (f.que === 'pausar') { t = 'Pausar en Wix hasta el ' + el_; d.push('pidió pausar ' + plan + ' y la pausa automática no quedó'); }
    else if (f.que === 'reanudar') { t = 'Reanudar en Wix'; d.push('terminó su pausa de ' + plan); u.push(f.el === diaDe(ahora) ? 'regresa hoy' : 'debía regresar el ' + el_); }
    else if (f.que === 'avisar-regreso') { t = 'Avísale que regresa el ' + el_; d.push('no salió su correo de aviso'); d.push('ese día termina su pausa de ' + plan + ' y se retoma su cobro'); }
    else if (f.que === 'cambio') {
      if (f.falta === 'cancelar') { t = 'Cancelar su plan anterior en Wix'; d.push('ya tiene el nuevo'); d.push('falta cancelar ' + plan + (f.inmediata ? ' de inmediato' : ' al final del periodo')); }
      else if (f.falta === 'vender') { t = 'Venderle ' + nuevo; d.push('ya se canceló ' + plan + ' y quiere cambiarse'); }
      else { t = 'Venderle ' + nuevo + ' y cancelar el actual'; d.push('se queda, pero cambia ' + plan); }
      if (antes) u.push(antes);
    } else if (f.que === 'opciones') { t = 'Mándale opciones de horario o disciplina'; d.push('se queda con ' + plan + ' si algo le acomoda'); }
    else if (f.que === 'sin-encuesta') { t = 'Escríbele para despedirla'; d.push(plan + ' se canceló en Wix sin pasar por la página de bajas'); }
    else if (f.que === 'cobro-doble') { t = 'Revisar si hay que reembolsarle su cargo'; d.push('lo pagó en línea cuando su baja ya estaba cerrada'); d.push('el cargo ya no se cobra'); }
    else { t = 'Revisar si hay que reembolsarle su cargo'; d.push('lo pagó en línea, pero ' + plan + ' ya no aparece en Wix'); }
    var frase = function (xs) { var x = xs.join(' · '); return x.charAt(0).toUpperCase() + x.slice(1); };
    return { t: t, d: frase(d), u: frase(u) };
  }
  /** «Por resolver» cuenta también las bajas, y «Nadie con pendiente» no las contradice. */
  function conBajas(doc, hay, tx) {
    var b = doc.getElementById('bloqueBajas'), pp = doc.getElementById('bloquePrimeras'), n = ((b && !b.hidden && b.abiertas) || 0) + ((pp && !pp.hidden && pp.abiertas) || 0), sr = doc.getElementById('sinResolver'), c = doc.getElementById('conteoResolver');
    if (b) b.llegadas = { hay: hay, tx: tx };
    sr.textContent = n && tx.ok && tx.vacio ? 'De las que ya llegaron, nadie con pendiente ✓' : tx.vacio;
    c.textContent = hay + n ? '(' + (hay + n) + ')' : '';
  }
  /** `est` = { filas, leido, falla } o null; `ui` = { todas, cerradas, envios: id → { enCurso, texto } }; `manos` = { marcar(f), corregir(f), aWix(f), repinta() }. */
  function pintarBajas(doc, est, ahora, ui, manos) {
    var blo = doc.getElementById('bloqueBajas'), cont = doc.getElementById('gruposBajas'), nota = doc.getElementById('notaBajas');
    if (!blo || !cont) return;
    var fs = (est && est.filas) || [], ab = fs.filter(function (f) { return f.grupo === 'abierta'; }), ce = fs.filter(function (f) { return f.grupo === 'cerrada'; });
    blo.hidden = !est || (!fs.length && !est.falla); blo.abiertas = ab.length;
    if (blo.llegadas) conBajas(doc, blo.llegadas.hay, blo.llegadas.tx);
    var act = doc.activeElement, foco = act && act.claveBj, nodos = {}; vaciar(cont); ui.nodos = nodos;
    if (blo.hidden) return;
    var clave = function (n, k) { n.claveBj = k; nodos[k] = n; return n; };
    doc.getElementById('cuentaBajas').textContent = ab.length ? '(' + ab.length + ')' : '';
    nota.textContent = !est.falla ? '' : est.leido ? 'No se pudo actualizar. Esto es de las ' + hora(new Date(est.leido).toISOString()) + '; se vuelve a intentar sola.' : 'No se pudo leer si hay bajas o cambios por atender. Se vuelve a intentar sola.';
    nota.hidden = !nota.textContent;
    var fila = function (f) {
      var x = textoBaja(f, ahora), nombre = String(f.nombre || 'Clienta').slice(0, 80), env = ui.envios && tiene(ui.envios, f.id) ? ui.envios[f.id] : null, abierta = f.grupo === 'abierta';
      var li = el(doc, 'li', 'sc-fila'), q = el(doc, 'div', 'sc-quien'), h = el(doc, 'div', 'sc-que'), g = el(doc, 'div', 'le-btns');
      var sale = function (n) { if (n.addEventListener) ['click', 'auxclick'].forEach(function (e) { n.addEventListener(e, function () { if (manos) manos.aWix(f); }); }); return n; };
      q.appendChild(sale(clave(nombreNodo(doc, nombre, f.ficha, 'le-nombre'), f.id + '|ficha')));
      if (abierta) q.appendChild(el(doc, 'span', 'le-paso', (f.folio ? 'Folio ' + String(f.folio).slice(0, 12) + ' · ' : '') + cuandoClase(Date.parse(f.pedida), ahora)));
      h.appendChild(el(doc, 'b', null, x.t)); h.appendChild(el(doc, 'span', 'le-paso', x.d)); if (x.u) h.appendChild(el(doc, 'span', 'le-paso' + (f.urge ? ' ojo' : ''), x.u));
      if (env && !env.enCurso && env.texto) h.appendChild(el(doc, 'span', 'le-paso ojo', env.texto));
      var liga = function (texto, url, cls, titulo, k, wix) {
        if (!url) return;
        var a = clave(el(doc, 'a', 'le-btn ' + cls, texto), f.id + '|' + k);
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('title', titulo); a.setAttribute('aria-label', texto.replace(' ↗', '') + ': ' + nombre + ' (abre otra pestaña)');
        g.appendChild(wix ? sale(a) : a);
      };
      if (abierta) {
        var enWix = tiene(EN_WIX_BJ, f.que), chat = f.porCorreo ? null : ligaGHL(f.tel), plan = ligaDe({ destino: 'suscripciones' }, { nombre: nombre, detalle: { ficha: f.ficha } });
        if (enWix) liga('Ver su plan ↗', plan, '', 'Sus suscripciones en Wix', 'plan', true);
        liga('Su chat ↗', chat, enWix ? 'liga' : '', 'Abre su chat en GHL: tú le escribes', 'chat');
        if (!enWix && !chat) liga('Ver su ficha ↗', RE_FICHA.test(String(f.ficha || '')) ? f.ficha : null, '', 'Su ficha en Wix: ahí están sus datos', 'datos');
      }
      var mano = abierta ? manoBaja(f) : 'Corregir';
      if (mano || (env && env.enCurso)) {
        var b = clave(el(doc, 'button', 'le-btn liga', env && env.enCurso ? env.visto || 'Guardando…' : mano), f.id + '|mano');
        b.type = 'button'; b.disabled = !!(env && env.enCurso); b.setAttribute('aria-label', mano + ': ' + nombre);
        if (b.addEventListener) b.addEventListener('click', function () { if (manos) (abierta ? manos.marcar : manos.corregir)(f); });
        g.appendChild(b);
      }
      li.appendChild(q); li.appendChild(h); li.appendChild(g);
      return li;
    };
    var lista = function (xs) { var ul = el(doc, 'ul', 'le-lista le-clase sc-caja'); xs.forEach(function (f) { ul.appendChild(fila(f)); }); cont.appendChild(ul); };
    var pie = el(doc, 'div', 'bj-pie');
    var interruptor = function (k, texto) {
      var b = clave(el(doc, 'button', 'le-btn liga sc-mas', texto), 'g|' + k); b.type = 'button'; b.setAttribute('aria-expanded', ui[k] ? 'true' : 'false');
      if (b.addEventListener) b.addEventListener('click', function () { ui[k] = !ui[k]; if (manos) manos.repinta(); });
      pie.appendChild(b);
    };
    var dobla = ab.length > TOPE_BJ + 1;
    if (ab.length) lista(dobla && !ui.todas ? ab.slice(0, TOPE_BJ) : ab);
    if (dobla) interruptor('todas', ui.todas ? 'Ver menos' : 'Ver las ' + ab.length);
    if (ce.length) { interruptor('cerradas', 'Atendidas esta semana (' + ce.length + ')' + (ui.cerradas ? ' · ocultar' : '')); }
    if (dobla || ce.length) cont.appendChild(pie);
    if (ui.cerradas && ce.length) lista(ce);
    if (foco) {   // el repintado no tira el foco del teclado
      var n = nodos[foco] && !nodos[foco].disabled ? nodos[foco] : nodos[String(foco).split('|')[0] + '|ficha'] || doc.getElementById('tBajas');
      if (n && n.focus) try { n.focus({ preventScroll: true }); } catch (_) { /* sin foco */ }
    }
  }

  // ------------------------------------------------------------------ almacenamiento (solo las llaves de esta pantalla)
  function almacen(win) {
    var mem = {}, ok = false;
    try { win.localStorage.setItem('hera_mostrador_p', '1'); win.localStorage.removeItem('hera_mostrador_p'); ok = true; } catch (_) {}
    return {
      get: function (k) { if (!ok) return mem[k] == null ? null : mem[k]; try { return win.localStorage.getItem(k); } catch (_) { return mem[k] == null ? null : mem[k]; } },
      set: function (k, v) { mem[k] = v; if (ok) try { win.localStorage.setItem(k, v); } catch (_) {} },
      del: function (k) { delete mem[k]; if (ok) try { win.localStorage.removeItem(k); } catch (_) {} }
    };
  }

  // ------------------------------------------------------------------ sonido: golpe de cuenco (Web Audio, sin archivos)
  // Olmo 21-nov: «usa algo más Zen, como un golpe de cuenco breve». Cuenco tibetano sintetizado: parciales INARMÓNICOS
  // (razones 1 · 2.71 · 5.12 · 8.43 sobre ~330 Hz) con amplitudes decrecientes, ataque suave de 6 ms, caída exponencial
  // (los agudos se apagan antes) y un leve batido: los dos parciales graves van con dos osciladores desafinados ~1.4 Hz.
  // Revisión 21-nov: a 236 Hz y pico −12.7 dBFS casi no se oía en bocinas de laptop o monitor; ahora el fundamental va a
  // 330 Hz, el 2.º parcial (894 Hz, donde sí suenan) pesa más, el fundamental dura un poco más (τ 1 s: más «cuenco») y el
  // volumen sube (alto ≈ −2.5 dBFS de pico). Sigue en 2.5 s y nunca satura: la suma de los picos es el volumen (≤ 0.85).
  // La MISMA receta la usa scripts/cuenco-wav.mjs para escribir un WAV de muestra (muestrasCuenco).
  var CUENCO = {
    f0: 330, ataque: 0.006, duracion: 2.5, desvanecer: 0.35,
    // [razón, amplitud relativa, constante de caída τ en s, batido en Hz (0 = un solo oscilador)]
    parciales: [[1, 1, 1.0, 1.4], [2.71, 0.7, 0.55, 1.8], [5.12, 0.24, 0.3, 0], [8.43, 0.11, 0.18, 0]]
  };
  var VOLUMENES = { bajo: 0.25, medio: 0.5, alto: 0.85 };    // suma de los picos de las voces (1 = escala completa)
  var RELEVO_S = 0.035;                                      // un golpe nuevo apaga el anterior en ~35 ms (nunca se suman: no satura)
  function volumenDe(v) { return tiene(VOLUMENES, v) ? v : 'medio'; }
  /** Voces del golpe: { f, pico, tau } por oscilador (un parcial con batido = 2 osciladores a f ± batido/2, mitad cada uno). */
  function recetaCuenco(volumen) {
    var total = CUENCO.parciales.reduce(function (s, p) { return s + p[1]; }, 0), pico = VOLUMENES[volumenDe(volumen)], voces = [];
    CUENCO.parciales.forEach(function (p) {
      var f = CUENCO.f0 * p[0], a = pico * p[1] / total;
      if (p[3]) { voces.push({ f: f - p[3] / 2, pico: a / 2, tau: p[2] }); voces.push({ f: f + p[3] / 2, pico: a / 2, tau: p[2] }); }
      else voces.push({ f: f, pico: a, tau: p[2] });
    });
    return { ataque: CUENCO.ataque, duracion: CUENCO.duracion, desvanecer: CUENCO.desvanecer, voces: voces };
  }
  /** El golpe como muestras (−1…1) a `sr` Hz: la misma envolvente que agenda Web Audio (rampa lineal de ataque, luego
   *  e^(−t/τ) por voz, y el desvanecido final del maestro). Para el WAV de muestra y las pruebas. */
  function muestrasCuenco(sr, volumen) {
    var r = recetaCuenco(volumen), n = Math.ceil(r.duracion * sr), out = new Array(n), i, j;
    for (i = 0; i < n; i++) {
      var t = i / sr, m = t < r.duracion - r.desvanecer ? 1 : Math.max(0, (r.duracion - t) / r.desvanecer), x = 0;
      for (j = 0; j < r.voces.length; j++) {
        var v = r.voces[j], e = t < r.ataque ? v.pico * t / r.ataque : v.pico * Math.exp(-(t - r.ataque) / v.tau);
        x += e * Math.sin(2 * Math.PI * v.f * t);
      }
      out[i] = x * m;
    }
    return out;
  }
  /** Audio de la página. El navegador deja crear el AudioContext sin gesto, pero lo deja SUSPENDIDO hasta que alguien toca
   *  la página: `asegurar()` lo crea al arrancar (con el sonido encendido), `preparar()` lo reanuda desde un gesto y
   *  `corriendo()` dice si de verdad suena (si no, el botón dice «toca para activar»). `tocar` reanuda un contexto que se
   *  suspendió (la compu se durmió, cambió la bocina) y solo suena si arranca en ≤ 1.5 s (nunca un golpe atrasado).
   *  `alCambiar` se llama cuando cambia su estado (para el botón). */
  function crearSonido(win, alCambiar) {
    var ctx = null, previo = null, ahora = function () { return Date.now(); };
    function asegurar() {
      try {
        var A = win.AudioContext || win.webkitAudioContext;
        if (A && !ctx) { ctx = new A(); if (ctx && typeof ctx.addEventListener === 'function') ctx.addEventListener('statechange', function () { if (alCambiar) alCambiar(); }); }
      } catch (_) { ctx = null; }
      return ctx;
    }
    function reanudar() { try { if (ctx && ctx.state !== 'running' && ctx.state !== 'closed' && ctx.resume) return ctx.resume(); } catch (_) {} return null; }
    function golpe(volumen) {
      try {
        var t = ctx.currentTime, r = recetaCuenco(volumen), t0 = t + (previo ? RELEVO_S : 0.01), fin = t0 + r.duracion;
        if (previo && previo.fin > t) { previo.g.gain.cancelScheduledValues(t); previo.g.gain.setTargetAtTime(0, t, RELEVO_S / 4.5); }
        var maestro = ctx.createGain();
        previo = { g: maestro, fin: fin };
        maestro.gain.setValueAtTime(1, t0); maestro.gain.setValueAtTime(1, fin - r.desvanecer); maestro.gain.linearRampToValueAtTime(0, fin);
        maestro.connect(ctx.destination);
        r.voces.forEach(function (v) {
          var o = ctx.createOscillator(), g = ctx.createGain();
          o.type = 'sine'; o.frequency.value = v.f;
          g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(v.pico, t0 + r.ataque); g.gain.setTargetAtTime(0, t0 + r.ataque, v.tau);
          o.connect(g); g.connect(maestro); o.start(t0); o.stop(fin + 0.05);
        });
      } catch (_) {}
    }
    return {
      asegurar: asegurar,
      corriendo: function () { return !!ctx && ctx.state === 'running'; },
      preparar: function () { asegurar(); var p = reanudar(); if (p && p.then) p.then(alCambiar, function () {}); else if (alCambiar) alCambiar(); },
      tocar: function (volumen) {
        if (!asegurar()) return;
        if (ctx.state === 'running') return golpe(volumen);
        var t = ahora(), p = reanudar();
        if (p && typeof p.then === 'function') p.then(function () { if (ctx.state === 'running' && ahora() - t <= 1500) golpe(volumen); }, function () {});
      }
    };
  }

  // ------------------------------------------------------------------ arranque
  // ------------------------------------------------------------------ accesos de coaches (Olmo 15-dic, docs/COACHES.md)
  /** PIN al azar de 6 números: ni todos iguales ni en escalera (el servidor tampoco los acepta). */
  function pinNuevo(win) {
    for (;;) {
      var a = new Uint32Array(1); win.crypto.getRandomValues(a);
      if (a[0] >= 4294000000) continue;                          // sin sesgo: 4294 vueltas completas de un millón
      var p = ('00000' + (a[0] % 1000000)).slice(-6);
      if (!/^(\d)\1+$/.test(p) && '01234567890'.indexOf(p) < 0 && '09876543210'.indexOf(p) < 0) return p;
    }
  }
  var ERR_ACCESO = { correo: 'Revisa el correo.', nombre: 'Escribe nombre y apellido, sin números.', pin: 'El PIN son 6 números que no sean iguales ni seguidos.',
    'ya-correo': 'Ese correo ya está en la lista. Busca a la persona abajo y usa «PIN nuevo».', 'ya-nombre': 'Ya hay un acceso con ese nombre.',
    'no-esta': 'Esa persona ya no está en la lista.', 'con-acceso': 'Primero quítale el acceso.', 'sin-pin': 'Esa persona todavía no tiene PIN: no hay sesión que cerrar.', lleno: 'La lista está llena: borra a quien ya no esté.', despacio: 'Espera un segundo y vuelve a intentar.' };
  var LIGA_COACHES = 'https://instructores.herazenter.com';
  function mensajeCoach(nombre, correo, pin) {
    return 'Hola, ' + String(nombre).split(' ')[0] + '. Aquí ves tus clases y quién viene:\n' + LIGA_COACHES + '\nEntra con tu correo (' + correo + ') y este PIN: ' + pin + '\nEs solo para ti, no lo compartas.';
  }
  /** El panel: `api` es el de la pantalla (lleva su token) y `alVencer` la manda a la contraseña. El PIN solo se ve al crearlo. */
  function panelAccesos(win, api, alVencer) {
    var doc = win.document, $ = function (id) { return doc.getElementById(id); }, dlg = $('dlgAccesos');
    if (!dlg || !$('accesos') || typeof dlg.showModal !== 'function') return;
    var filas = null, nombres = null, editando = null, quitando = null, cerrando = null, ocupado = false;
    function boton(txt, cls, f) { var b = el(doc, 'button', 'chip-btn' + (cls ? ' ' + cls : ''), txt); b.type = 'button'; b.disabled = ocupado; b.addEventListener('click', f); return b; }
    function decir(txt, mal, mensaje) {
      var caja = $('acAviso'); vaciar(caja); if (!txt) return;
      var a = el(doc, 'div', 'ac-aviso' + (mal ? ' mal' : ''), txt); caja.appendChild(a);
      if (mensaje) {
        a.appendChild(el(doc, 'pre', '', mensaje));
        var b = boton('Copiar mensaje', 'primario', function () {
          win.navigator.clipboard.writeText(mensaje).then(function () { b.textContent = 'Copiado ✓'; }, function () { b.textContent = 'Selecciónalo y cópialo'; });
        });
        b.disabled = false; a.appendChild(b);
      }
      dlg.scrollTop = 0;
    }
    function pedir(datos) {
      ocupado = true; pintarAccesos(); $('acGuardar').disabled = true;
      return api('accesosCoach', datos).then(function (x) {
        if (x.s === 401) { dlg.close(); alVencer(); return null; }
        if (x.s === 200 && x.j && x.j.ok) { filas = x.j.filas; nombres = x.j.nombres; return true; }
        decir(ERR_ACCESO[x.j && x.j.error] || TEXTOS.red, true); return false;
      }, function () { decir(TEXTOS.red, true); return false; })
        .then(function (r) { ocupado = false; $('acGuardar').disabled = false; pintarAccesos(); return r; });
    }
    function abrirForm(f) {                                        // sin `f` es alta; con `f`, PIN nuevo de esa persona
      editando = f || null; quitando = cerrando = null; decir('');
      $('acForm').hidden = false; $('acNuevo').hidden = true;
      $('acCampoNombre').hidden = $('acCampoCorreo').hidden = !!f;
      $('acNombre').value = f ? f.nombre : ''; $('acCorreo').value = f ? f.correo : ''; $('acPin').value = pinNuevo(win);
      $('acGuardar').textContent = f ? 'Guardar PIN de ' + f.nombre.split(' ')[0] : 'Dar acceso';
      pintarAccesos(); dlg.scrollTop = 0; (f ? $('acPin') : $('acNombre')).focus();
    }
    function cerrarForm() { editando = null; $('acForm').hidden = true; $('acNuevo').hidden = false; $('acPin').value = ''; }
    function textoUso(f) {
      if (f.hace == null) return f.pin === false ? 'No la usa: todavía no tiene PIN' : 'No la usa: aún no abre su página';
      return (f.usa ? 'La usa: la abrió ' : 'No la usa: la abrió por última vez ') + (f.hace === 0 ? 'hoy' : f.hace === 1 ? 'ayer' : 'hace ' + f.hace + ' días');
    }
    function renglon(f) {
      var li = el(doc, 'li'), q = el(doc, 'div', 'ac-quien'), primero = f.nombre.split(' ')[0];
      var nom = el(doc, 'b', '', f.nombre), conPunto = f.activo && typeof f.usa === 'boolean';
      if (conPunto) { var pt = el(doc, 'i', 'ac-punto ' + (f.usa ? 'si' : 'no')); pt.setAttribute('aria-hidden', 'true'); nom.insertBefore(pt, nom.firstChild); }
      q.appendChild(nom);
      if (conPunto) q.appendChild(el(doc, 'span', 'ac-uso', textoUso(f)));
      q.appendChild(el(doc, 'span', '', f.correo));
      if (f.activo && f.clases === 0) q.appendChild(el(doc, 'span', 'ac-ojo', 'Sin clases en las próximas 3 semanas: revisa si sigue en Hera o si su nombre está igual que en Wix.'));
      else if (f.activo && f.clases > 0) q.appendChild(el(doc, 'span', '', f.clases === 1 ? '1 clase en las próximas 3 semanas' : f.clases + ' clases en las próximas 3 semanas'));
      li.appendChild(q);
      if (quitando === f.correo) {
        q.appendChild(el(doc, 'span', 'ac-ojo', f.activo ? '¿Quitarle el acceso a ' + primero + '? Ya no podrá ver sus clases.' : '¿Borrar a ' + primero + ' de la lista?'));
        li.appendChild(boton(f.activo ? 'Sí, quitar' : 'Sí, borrar', 'primario', function () {
          quitando = null;
          pedir({ op: f.activo ? 'quitar' : 'borrar', correo: f.correo }).then(function (r) { if (r) decir(f.activo ? f.nombre + ' ya no tiene acceso.' : f.nombre + ' ya no está en la lista.'); });
        }));
        li.appendChild(boton('No', '', function () { quitando = null; pintarAccesos(); }));
      } else if (cerrando === f.correo) {
        q.appendChild(el(doc, 'span', 'ac-ojo', '¿Cerrar la sesión de ' + primero + ' en todos sus dispositivos? Podrá volver a entrar con su mismo PIN.'));
        li.appendChild(boton('Sí, cerrar', 'primario', function () {
          cerrando = null;
          pedir({ op: 'cerrar', correo: f.correo }).then(function (r) { if (r) decir('Listo: ' + f.nombre + ' tiene que volver a entrar con su correo y su PIN.'); });
        }));
        li.appendChild(boton('No', '', function () { cerrando = null; pintarAccesos(); }));
      } else {
        if (f.activo && f.pin === false) li.appendChild(boton('Crear PIN', 'primario', function () { cerrarForm(); ponerPin(f.correo, f.nombre, pinNuevo(win), { op: 'pin' }); }));
        else li.appendChild(boton(f.activo ? 'PIN nuevo' : 'Devolver acceso', '', function () { abrirForm(f); }));
        if (f.activo && f.pin !== false) li.appendChild(boton('Cerrar sesión', '', function () { cerrando = f.correo; quitando = null; cerrarForm(); decir(''); pintarAccesos(); }));
        li.appendChild(boton(f.activo ? 'Quitar acceso' : 'Borrar', '', function () { quitando = f.correo; cerrando = null; cerrarForm(); decir(''); pintarAccesos(); }));
      }
      return li;
    }
    function pintarAccesos() {
      var caja = $('acLista'), dl = $('acNombres'); vaciar(caja); vaciar(dl); $('acNuevo').disabled = ocupado;
      if (!filas) { if (ocupado) caja.appendChild(el(doc, 'p', 'dlg-nota', 'Cargando…')); return; }
      (nombres || []).forEach(function (n) { var o = el(doc, 'option'); o.value = n; dl.appendChild(o); });
      var conUso = filas.filter(function (f) { return f.activo && typeof f.usa === 'boolean'; });
      if (conUso.length) {
        var si = conUso.filter(function (f) { return f.usa; }).length, res = el(doc, 'p', 'dlg-nota ac-resumen');
        [['si', si + ' la usan'], ['no', (conUso.length - si) + ' no la usan']].forEach(function (x) {
          var s = el(doc, 'span', '', x[1]), pt = el(doc, 'i', 'ac-punto ' + x[0]); pt.setAttribute('aria-hidden', 'true'); s.insertBefore(pt, s.firstChild); res.appendChild(s);
        });
        res.appendChild(el(doc, 'span', '', 'Verde: abrió su página en los últimos 14 días. Se empezó a contar en diciembre de 2026.'));
        caja.appendChild(res);
      }
      var grupo = function (f) { return !f.activo ? 'Sin acceso' : f.pin === false ? 'Falta su PIN' : 'Con acceso'; };
      ['Falta su PIN', 'Con acceso', 'Sin acceso'].forEach(function (g) {
        var xs = filas.filter(function (f) { return grupo(f) === g; });
        if (!xs.length) { if (g === 'Con acceso') caja.appendChild(el(doc, 'p', 'dlg-nota', 'Todavía nadie tiene acceso.')); return; }
        caja.appendChild(el(doc, 'h3', 'ac-tit', g + ' · ' + xs.length));
        var ul = el(doc, 'ul', 'ac-filas'); xs.forEach(function (f) { ul.appendChild(renglon(f)); }); caja.appendChild(ul);
      });
      if (nombres && nombres.length) caja.appendChild(el(doc, 'p', 'dlg-nota', 'Dan clase estas 3 semanas y no tienen acceso: ' + nombres.join(', ') + '.'));
    }
    /** Guarda el PIN y enseña, una sola vez, el mensaje listo para copiar. */
    function ponerPin(correo, nombre, pin, datos) {
      datos.correo = correo; datos.pin = pin;
      return pedir(datos).then(function (r) {
        if (!r) return;
        cerrarForm(); decir('Listo. Mándale esto a ' + nombre.split(' ')[0] + ' (el PIN solo se ve ahora):', false, mensajeCoach(nombre, correo, pin));
      });
    }
    $('accesos').addEventListener('click', function () { cerrarForm(); quitando = cerrando = null; filas = null; decir(''); dlg.showModal(); pedir({ op: 'ver' }); });
    $('acCerrar').addEventListener('click', function () { dlg.close(); });
    dlg.addEventListener('close', function () { cerrarForm(); decir(''); });      // el PIN no se queda en la pantalla
    $('acNuevo').addEventListener('click', function () { abrirForm(null); });
    $('acCancelar').addEventListener('click', function () { cerrarForm(); decir(''); });
    $('acOtro').addEventListener('click', function () { $('acPin').value = pinNuevo(win); });
    $('acForm').addEventListener('submit', function (ev) {
      ev.preventDefault(); if (ocupado) return;
      var f = editando, pin = $('acPin').value.trim(), correo = f ? f.correo : $('acCorreo').value.trim().toLowerCase(), nombre = f ? f.nombre : $('acNombre').value.trim().replace(/\s+/g, ' ');
      ponerPin(correo, nombre, pin, f ? { op: 'pin' } : { op: 'alta', nombre: nombre });
    });
  }

  function arrancar(win) {
    var doc = win.document, url = apiUrl(win.location), ls = almacen(win), sonido = crearSonido(win, function () { sonidoUi(); });
    // Relojes de la ventana (en las pruebas, unos falsos que no dejan vivo al proceso).
    var setTimeout = function (f, ms) { return win.setTimeout(f, ms); }, clearTimeout = function (h) { return win.clearTimeout(h); };
    var setInterval = function (f, ms) { return win.setInterval(f, ms); };
    var estado = null, timer = null, cargando = false, inicioLlegadas = 0, ultimaCarga = 0, tocaba = 0, tituloBase = doc.title;
    // v3: la señal va por su lado (no se congela mientras corre un «llegadas» largo) y a ritmo fijo (de inicio a inicio).
    var cargandoSenal = false, inicioSenal = 0;
    var anunciadas = {}, notificadasSenal = {};             // llegadas que ya salieron por la señal (recuadro / notificación)
    // Revisión 21-nov: `retiradas` = hora de la última retirada de cada id (lo anterior que otra instancia vuelva a escribir sin
    // retirar no resucita a quien ya se quitó, A1); `silencio` = cuándo se vio su última falla pasajera de Wix (los reintentos
    // de la cola no vuelven a sonar cada 20 s; el recuadro sale cuando la lista ya la trae); `esperadas` = llegadas de la
    // señal que la lista todavía no trae (relecturas con espera creciente, M3).
    // Todo por la hora del SERVIDOR de cada entrada (`ts`), no por el reloj de esta compu.
    var retiradas = {}, anuncioTs = {}, silencio = {}, esperadas = {}, intento = 0, reintentosCambio = 0, vivas = [];
    var consola = win.console && typeof win.console.info === 'function' ? win.console : null;
    var sinVer = [], alerta = '', avisoSesion = false, worker = null;
    // Señal (Olmo 21-nov, ≤ 5 s): `senalSeg` > 0 solo con un servidor que la tiene y mientras hay clases.
    var senalSeg = 0, senalVista = null, proximoRepaso = 0, pideFresco = false, fallasSenal = 0, ahoraServidor = 0;
    // Desfase del reloj de la compu contra el del servidor: el cambio de bloque («Se van yendo») usa la hora del servidor.
    var desfase = 0, ahoraMs = function () { return Date.now() + desfase; };
    var recuadros = [], sonaron = {};
    // v3.1: catálogo de temas (lo manda el servidor una vez), renglones provisionales (id → tarjeta con su detalle de la señal),
    // lo que ya se notificó con sus temas (id → texto) y la tarjeta que salió por la señal (para su renglón provisional).
    var catalogo = null, provisionales = {}, notificadasTemas = {}, deLaSenal = {};
    // Revisión v3.1 (M1): `confirmadas` = hora del SERVIDOR de la última lectura de la lista que traía su tarjeta CON detalle.
    // Si después se va de la lista (la quitaron en el panel de Wix: la señal no trae retirada), su entrada vieja de la señal
    // (sigue ahí 3 min) no revive el provisional cuando otra llegada reescribe la señal. Un check-in nuevo trae hora nueva y sí sale.
    var confirmadas = {};
    // Latencia (Olmo 21-nov noche): directorio de nombres del día (para `deSenal`) y el cronómetro: reloj del servidor como NTP
    // (`srv` de cada respuesta), el de cada llegada que trae la señal (id → {k, i, visto}) y, con ?medir=1, sus filas.
    var directorio = null, relojPag = null, cronos = {}, mediciones = [], medidas = {};
    var MEDIR = /(^|[?&])medir=1(&|$)/.test(String((win.location && win.location.search) || ''));
    var horaServidor = function () { return Date.now() + (relojPag ? relojPag.off : desfase); };
    relojRecuadros = horaServidor;
    // Primera clase (Olmo 23-nov): «Compró / No compró / Lo piensa» se guarda en el servidor; mientras, el renglón se va.
    // Olmo 4-dic: + «Reservó otra clase» y el «No compró» del submenú con su razón, su nota y «descartada».
    alMarcarMuestra = function (id, resultado, boton, extra) {
      if (enviandoMuestra(id)) return;                           // revisión 4-dic: uno a la vez por tarjeta
      var cual = extra ? (extra.descartada === true ? 'descartar' : 'guardar') : resultado;
      // El estado va en `envioMuestra` (sobrevive al repintado); el nodo se toca también por si no hay repintado de por medio.
      var fijar = function (texto, enCurso, bloqueado) {
        envioMuestra[id] = { cual: cual, enCurso: !!enCurso, texto: texto, bloqueado: !!bloqueado };
        if (boton) { boton.disabled = !!enCurso || !!bloqueado; boton.textContent = texto; }
        vivoMuestra(id, texto);                                  // revisión 2 (4-dic): también para el lector de pantalla
        if (!enCurso) repintar(String(id));                    // revisión 3: respuesta (no clic): no tira la nota de OTRA tarjeta
      };
      fijar('Guardando…', true);
      var cuerpo = { id: id, resultado: resultado, ver: 2 };    // revisión 4 (5-dic): ver 2 = conoce agendo, razón y descarte
      if (extra && extra.razon) cuerpo.razon = extra.razon;
      if (extra && extra.nota) cuerpo.nota = String(extra.nota).slice(0, TOPE_NOTA);
      if (extra && extra.descartada === true) cuerpo.descartada = true;
      if (extra && typeof extra.antes === 'string') cuerpo.antes = extra.antes;   // revisión 2: no pisar la marca de la otra compu
      api('muestra', cuerpo).then(function (x) {
        delete envioMuestra[id];                                 // ya volvió: lo que siga lo vuelve a fijar (error) o es la marca
        if (x.s === 401) { sesionPerdida(); return; }            // revisión 23-nov: un 403 (servidor aún sin publicar) NO saca a la pantalla
        // Revisión 2 (4-dic): la otra compu la marcó mientras el submenú estaba abierto: no se pisó. El submenú lo avisa y
        // el siguiente «Guardar» la cambia a sabiendas (manda esa marca como `antes`).
        if (x.s === 409 && x.j && x.j.error === 'ya-marcada') {
          if (tiene(submenuMuestra, id)) submenuMuestra[id].otra = { en: typeof x.j.marcadoEn === 'string' ? x.j.marcadoEn : '', r: x.j.resultado || null };
          fijar('Ya la marcaron en otra compu · revisa y guarda otra vez', false);
          return;
        }
        if (x.s === 409) { fijar('No es su primera clase', false, true); return; }
        // Olmo 4-dic: con «Otra», una nota que solo traía un teléfono o un correo queda vacía al limpiarla en el servidor.
        if (x.s === 400 && x.j && x.j.error === 'nota-otra') { fijar('Falta la nota (sin teléfonos ni correos) · reintentar', false); return; }
        if (x.s !== 200 || !x.j || !x.j.ok) { fijar((x.s === 403 || x.s === 503 ? 'No disponible' : 'No se guardó') + ' · reintentar', false); return; }
        muestrasLocales[id] = { r: resultado, ms: Date.parse((x.j && x.j.marcadoEn) || '') || horaServidor(), razon: x.j.razon || null, nota: typeof x.j.nota === 'string' ? x.j.nota : '',
          descartada: x.j.descartada === true, proxima: resultado === 'agendo' ? (typeof x.j.proximaClase === 'string' ? x.j.proximaClase : null) : undefined };
        vivoMuestra(id, 'guardado «' + MUESTRA[resultado] + '»');
        delete editandoMuestra[id]; cerrarNoCompro(id); repintar(String(id));
      }, function () { fijar('Sin conexión · reintentar', false); });
    };
    alEditarMuestra = function () { repintar(true); };
    /** Revisión 2 (4-dic): «Guardando…», el error o «guardado» de una tarjeta, en una región aria-live que NO se repinta. */
    function vivoMuestra(id, texto) {
      var v = $('vivoMuestra'), t = ((estado && estado.tarjetas) || []).concat((primerasPend && primerasPend.filas) || []).filter(function (y) { return y.id === id; })[0];
      if (v) v.textContent = (t && t.nombre ? t.nombre + ': ' : '') + texto;
    }
    // Olmo 24-nov: «✓ Ya hice su check-in en Fitpass» (o «Aún no», al corregir) se guarda en el servidor (la otra compu lo ve).
    alMarcarMarket = function (id, ok, boton) {
      if (boton) { boton.disabled = true; boton.textContent = 'Guardando…'; }
      api('marketOk', { id: id, ok: ok }).then(function (x) {
        if (x.s === 401) { sesionPerdida(); return; }            // un 403 (servidor aún sin publicar) NO saca a la pantalla
        if (x.s === 409) { if (boton) boton.textContent = 'No es de marketplace'; return; }
        // Revisión 2-dic (#8): el servidor ya no la tiene como llegada de hoy (le quitaron el check-in en Wix). Con más de 80
        // llegadas la lista no la trae y la pantalla la conservaba para siempre («fantasma»): se quita aquí.
        // Solo la que ya no venía en la lista (la que se conservaba): una recién llegada con un 404 de una instancia con su
        // lectura del día atrasada (10 s) se queda y el botón ofrece reintentar.
        if (x.s === 404 && x.j && x.j.error === 'sin-llegada' && esConservada(id)) { quitarTarjeta(id); return; }
        if (x.s !== 200 || !x.j || !x.j.ok) { if (boton) { boton.disabled = false; boton.textContent = (x.s === 403 || x.s === 503 ? 'No disponible' : 'No se guardó') + ' · reintentar'; } return; }
        marketLocales[id] = { ok: ok, ms: Date.parse((x.j && x.j.marcadoEn) || '') || horaServidor() }; delete editandoMarket[id]; repintar(String(id));
      }, function () { if (boton) { boton.disabled = false; boton.textContent = 'Sin conexión · reintentar'; } });
    };
    alEditarMarket = function () { repintar(true); };
    function esConservada(id) { return !!(estado && (estado.tarjetas || []).some(function (t) { return t.id === id && t.conservada; })); }
    function quitarTarjeta(id) {
      if (estado && Array.isArray(estado.tarjetas)) estado.tarjetas = estado.tarjetas.filter(function (t) { return t.id !== id; });
      delete provisionales[id]; delete editandoMarket[id]; quitarRecuadro(id); repintar();
    }
    function listaProv() { var out = [], id; for (id in provisionales) if (Object.prototype.hasOwnProperty.call(provisionales, id)) out.push(provisionales[id]); return out; }
    function listaRecientes() { var out = [], id; for (id in deLaSenal) if (Object.prototype.hasOwnProperty.call(deLaSenal, id)) out.push({ id: id, hora: deLaSenal[id].hora }); return out; }
    /** `forzar` (revisión 2, 4-dic): lo pide recepción (un clic, true): repinta aunque esté escribiendo la nota. Revisión 3: un
     *  id = la respuesta de esa tarjeta: repinta salvo que se esté escribiendo la nota de OTRA. */
    function repintar(forzar) { if (estado && !$('vistaLista').hidden) pintar(doc, estado, ahoraMs(), listaProv(), listaRecientes(), typeof forzar === 'string' ? forzar : !!forzar); }
    /** Renglón provisional de una llegada de la señal que ya trae sus pendientes (o lo callado del equipo). */
    function ponerProvisional(e, sn) {
      if (conDetalle(e.id) || (!sn.p && !sn.eq)) return false;
      var ant = provisionales[e.id], b = deLaSenal[e.id] || ((estado && estado.tarjetas) || []).filter(function (x) { return x.id === e.id; })[0];
      if (!b) return false;                                     // sin nombre (no estaba en «Faltan por llegar»): por la lista
      var t = { id: e.id, nombre: b.nombre, iniciales: b.iniciales, origen: 'tablet', hora: e.ts, clase: b.clase, lugares: b.lugares,
        desde: ant ? ant.desde : Date.now(), nueva: true, hasta: Date.parse(e.ts) + PROVISIONAL_MS, detalle: detalleProvisional(sn, b.ficha) };
      provisionales[e.id] = t;
      return true;
    }
    /** La lista ya trae su detalle (lo confirma o lo reemplaza): fuera el provisional. Si nunca la trae, a los 5 min. */
    function limpiarProvisionales() {
      var ya = ahoraMs();
      for (var id in provisionales) if (Object.prototype.hasOwnProperty.call(provisionales, id)) {
        var t = ((estado && estado.tarjetas) || []).filter(function (x) { return x.id === id; })[0];
        if ((t && t.detalle) || (!t && ya > provisionales[id].hasta)) delete provisionales[id];
      }
    }
    var miId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    var $ = function (id) { return doc.getElementById(id); };
    var Notif = win.Notification;

    function api(accion, datos, ms) {
      var cuerpo = { accion: accion };
      if (accion !== 'entrar') cuerpo.token = ls.get(TOKEN_KEY);
      for (var k in datos || {}) cuerpo[k] = datos[k];
      var ctl = null;
      try { ctl = typeof win.AbortController === 'function' ? new win.AbortController() : null; } catch (_) { ctl = null; }
      // text/plain: petición «simple» entre dominios, sin preflight (igual que el kiosco).
      var envio = Date.now();
      var p = win.fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(cuerpo),
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
        .then(function (r) { return r.json().catch(function () { return null; }).then(function (j) {
          // Cronómetro: el reloj del servidor como NTP (sin el tiempo de proceso); un servidor viejo sin `srv`, con `ahora`.
          var recibo = Date.now();
          if (j && j.srv) relojPag = mejorReloj(relojPag, muestraReloj(envio, recibo, j.srv), recibo);
          else if (j && typeof j.ahora === 'string' && Number.isFinite(Date.parse(j.ahora))) relojPag = mejorReloj(relojPag, { off: Date.parse(j.ahora) - (envio + recibo) / 2, rtt: recibo - envio }, recibo);
          return { s: r.status, j: j }; }); });
      return conTiempo(p, ms || TIEMPO_FETCH_MS, function () { if (ctl) ctl.abort(); }, win);
    }
    function ponerTitulo() { doc.title = tituloDe(tituloBase, sinVer.length, alerta); }
    function red(ok, txt, dormido) {
      $('punto').className = 'punto' + (ok ? (dormido ? ' dormido' : '') : ' off');
      $('estadoTxt').textContent = txt;
      $('estadoTxt').setAttribute('title', txt);   // en celular se corta con «…»: así se lee completo
      alerta = ok ? '' : 'Sin conexión'; ponerTitulo();
    }
    function irClave(msg) {
      pararEspera(); pararSc(); pararBj(); pararPp();
      clearTimeout(timer); if (worker) worker.postMessage(0); tocaba = 0; estado = null; senalSeg = 0; senalVista = null; pideFresco = false; inicioSenal = 0;
      recuadros = []; pintarRecuadros(doc, recuadros, null); provisionales = {}; confirmadas = {};
      $('vistaLista').hidden = true; $('vistaClave').hidden = false;
      $('errorClave').textContent = msg || '';
      try { $('clave').focus(); } catch (_) {}
    }
    // ---- lista de espera (Olmo 16-dic): su propio sondeo; no toca el de las llegadas.
    var esp = null, espTimer = null, espIni = 0, espVistas = null, espEnvios = {}, espMarca = 0;
    var espPicando = 0;   // botón apretado: repintar entre apretar y soltar se come el clic
    function pintaEspera() { if (Date.now() - espPicando < 1500) { setTimeout(pintaEspera, 1600); return; } if (!$('vistaLista').hidden) pintarEspera(doc, esp, ahoraMs(), espEnvios, alPicarEspera); }
    /** «Escribirle» es una liga: primero que abra el chat y luego se marca (marcar repinta y la quitaría a medio clic). */
    function alPicarEspera(p, e) { if (e === 'escribiendo') setTimeout(function () { marcarEspera(p, e); }, 0); else marcarEspera(p, e); }
    function programarEspera(seg) { clearTimeout(espTimer); espTimer = setTimeout(function () { leerEspera(); }, Math.max(1, seg) * 1000); }
    function pararEspera() { clearTimeout(espTimer); esp = null; espVistas = null; espEnvios = {}; espIni = 0; pintarEspera(doc, null, ahoraMs(), {}, null); }
    /** Los «no se guardó» se quitan solos: en cuanto su marca cambia, ya no espera, o al minuto. */
    function limpiarEnvios(cs) {
      var n = {}, id;
      cs.forEach(function (c) { c.espera.forEach(function (p) { n[p.id] = p.n; }); });
      for (id in espEnvios) if (tiene(espEnvios, id) && !espEnvios[id].enCurso && (n[id] !== espEnvios[id].n || Date.now() - espEnvios[id].ms > 60000)) delete espEnvios[id];
    }
    /** A quien ya se le había avisado y dejó de esperar: Wix la pasó a la clase o ella se salió. Se dice 10 min; no desaparece sin más. */
    function seFueron(antes, cs, ahora) {
      var hay = {}, out = ((antes && antes.fueron) || []).filter(function (f) { return ahora - f.ms < 600000; });
      cs.forEach(function (c) { c.espera.forEach(function (p) { hay[p.id] = 1; }); });
      ((antes && antes.clases) || []).forEach(function (c) {
        if (Date.parse(c.inicio) > ahora) c.espera.forEach(function (p) {
          if (!hay[p.id] && p.n > 0 && p.paso !== 'no-pudo' && p.paso !== 'dentro') out.push({ ms: ahora, texto: String(p.nombre || 'Alumna') + ' ya no espera ' + claseCorta(c) + ': entró a la clase o se salió de la lista. Revísalo en Wix.' });
        });
      });
      return out;
    }
    /** Guarda la lista y avisa (cuenco y notificación del sistema) si a alguien le acaba de tocar. La primera lectura no suena, ni
     *  lo que resulta de picar un botón en ESTA compu (`propia`). → false si no trae lista. */
    function alLeerEspera(j, propia) {
      var cs = leerClasesEspera(j && j.clases), t = Date.parse(j && j.ahora) || ahoraMs();
      if (!cs) return false;
      if (esp && t < esp.sello) return true;                     // respuesta cruzada: ya se pintó una más nueva
      var ahora = ahoraMs(), primera = !espVistas;
      espVistas = espVistas || {};
      esp = { clases: cs, leido: ahora, sello: t, falla: false, fueron: seFueron(esp, cs, ahora) };
      var xs = nuevasEspera(cs, espVistas, ahora), soy = xs.length ? lider() : false;
      if (xs.length && !soy && !propia && !primera) xs.forEach(function (x) { delete espVistas[x.clave]; });   // avisa la otra pestaña; si la cierran, avisa esta
      limpiarEnvios(cs);
      if (!cs.some(tocaEn)) cerrarNotificaciones(function (tag) { return tag === TAG_ESPERA; });   // ya la atendieron (aquí o en la otra compu)
      if (xs.length && !propia && (!primera || enSegundoPlano(doc)) && soy) {
        var n = avisoEspera(xs, ahora);
        notificar(n); if (sonidoOn()) sonido.tocar(volumen());
        if ($('vivoEspera')) $('vivoEspera').textContent = n.titulo + '. ' + n.cuerpo;
      }
      pintaEspera();
      return true;
    }
    function leerEspera(fresco) {
      if (!ls.get(TOKEN_KEY)) return;
      if (espIni && Date.now() - espIni < TIEMPO_FETCH_MS + 5000) { programarEspera(5); return; }   // ya hay una en camino
      var ini = espIni = Date.now(), seg = 60;
      programarEspera(90);                                       // red de seguridad: si la respuesta se pierde, sigue preguntando
      api('espera', fresco ? { fresco: 1 } : null).then(function (x) {
        if (espIni !== ini) return;                              // salió de la pantalla
        if (x.s === 401) { espIni = 0; sesionPerdida(); return; }
        if (x.s === 429) seg = (x.j && x.j.espera) || 2;
        else if (x.s === 403 || x.s === 400) seg = 600;          // servidor aún sin publicar: la sección no sale
        else if (x.s !== 200 || !x.j || !x.j.ok) throw new Error('espera');
        else if (ini < espMarca) seg = 1;                        // se marcó a alguien mientras venía: ya es vieja
        else if (alLeerEspera(x.j)) seg = Number(x.j.esperaSeg) || 60;
        else throw new Error('espera sin lista');
        espIni = 0; programarEspera(seg);
      }).catch(function () {
        if (espIni !== ini) return;
        espIni = 0; esp = { clases: (esp && esp.clases) || [], leido: (esp && esp.leido) || 0, sello: (esp && esp.sello) || 0, fueron: (esp && esp.fueron) || [], falla: true };
        pintaEspera(); programarEspera(30);
      });
    }
    function marcarEspera(p, e, intento) {
      if (!intento && espEnvios[p.id] && espEnvios[p.id].enCurso) return;
      var tk = ls.get(TOKEN_KEY);
      espEnvios[p.id] = { e: e, enCurso: true }; pintaEspera();
      var di = function (t) { if ($('vivoEspera')) $('vivoEspera').textContent = p.nombre + ': ' + t; };
      // Deja el letrero junto a su nombre; `n` = cómo quedó su marca: si después cambia, el letrero se va.
      var falla = function (t, n) { espEnvios[p.id] = { e: e, enCurso: false, texto: t, n: n, ms: Date.now() }; di(t); pintaEspera(); };
      var releer = function () { espMarca = Date.now(); espIni = 0; leerEspera(true); };
      api('esperaMarca', { id: p.id, n: p.n, e: e }).then(function (x) {
        if (ls.get(TOKEN_KEY) !== tk) return;                    // salió (o entró otra persona) mientras se guardaba
        if (x.s === 401) { sesionPerdida(); return; }
        if (x.s === 429 && (intento || 0) < 3) { setTimeout(function () { if (ls.get(TOKEN_KEY) === tk) marcarEspera(p, e, (intento || 0) + 1); }, 700); return; }
        if (x.s === 200 && x.j && x.j.ok) {
          delete espEnvios[p.id]; espMarca = Date.now(); di('guardado, «' + TEXTO_ESPERA[e] + '»');
          if (alLeerEspera(x.j, true)) programarEspera(Number(x.j.esperaSeg) || 60); else { pintaEspera(); releer(); }
          return;
        }
        if (x.s === 409 && x.j && x.j.error === 'ya-marcada') {
          var n = p.n + 1;
          (leerClasesEspera(x.j.clases) || []).forEach(function (c) { c.espera.forEach(function (q) { if (q.id === p.id) n = q.n; }); });
          espMarca = Date.now(); falla('Ya la marcaron en otra compu: revisa cómo quedó.', n);
          if (!alLeerEspera(x.j, true)) releer();
          return;
        }
        if (x.s === 409 && x.j && x.j.error === 'no-le-toca') { espMarca = Date.now(); falla('Ya no le toca: el lugar quedó para otra persona.', p.n); if (!alLeerEspera(x.j, true)) releer(); return; }
        if (x.s === 409) { falla('Ya tiene muchos cambios: anótalo aparte.', p.n); return; }
        if (x.s === 404) { falla('Ya no espera: entró a la clase o se salió de la lista.', p.n); releer(); return; }
        falla('No se guardó. Vuelve a intentar.', p.n); releer();
      }, function () { if (ls.get(TOKEN_KEY) !== tk) return; falla('Sin conexión: no se sabe si se guardó. Se está revisando…', p.n); releer(); });
    }
    // ---- clases sin canjear (Olmo 22-dic): su propio sondeo, cada 5 min; al volver de Wix se lee fresca.
    var sc = null, scTimer = null, scIni = 0, scMarca = 0, scWix = {}, scVolvio = 0, scOtra = null, scConLista = false, scUi = { abierto: {}, envios: {} }, scQuienes = [], scFila = null;
    var scPicando = 0;   // botón apretado: repintar entre apretar y soltar se come el clic
    var scManos = { marcar: abrirNoCobra, corregir: function (f) { marcarSc(f, { e: 'pendiente' }); }, aWix: function (f) { scWix[f.id] = Date.now(); }, repinta: pintaSc };
    function pintaSc() { if (Date.now() - scPicando < 1500) { setTimeout(pintaSc, 1600); return; } scUi.plegada = ls.get(PLEGADA_KEY) === diaDe(ahoraMs()); if (!$('vistaLista').hidden) pintarSinCanjear(doc, sc, ahoraMs(), scUi, scManos); }
    /** Esta compu recuerda que la ocultaron, solo por hoy: mañana amanece abierta, para que no se olviden (Olmo 22-dic). */
    function plegarSc(si) { if (si) ls.set(PLEGADA_KEY, diaDe(ahoraMs())); else ls.del(PLEGADA_KEY); pintaSc(); }
    function programarSc(seg, fresco) { clearTimeout(scTimer); scTimer = setTimeout(function () { leerSc(fresco); }, Math.max(1, seg) * 1000); }
    function pararSc() { clearTimeout(scTimer); clearTimeout(scOtra); sc = null; scIni = 0; scWix = {}; scVolvio = 0; scUi = { abierto: {}, envios: {} }; scQuienes = []; cerrarNoCobra(); pintarSinCanjear(doc, null, ahoraMs(), scUi, null); }
    /** ¿Sigue pendiente alguna que se abrió en Wix hace menos de 15 min? */
    function faltaVerSc() {
      var hay = false, k;
      for (k in scWix) if (tiene(scWix, k)) { if (Date.now() - scWix[k] > 900000) delete scWix[k]; else hay = true; }
      return hay;
    }
    function alVolverSc() {
      if (!faltaVerSc()) { if (sc && ahoraMs() - sc.leido > 300000) leerSc(); return; }
      if (Date.now() - scVolvio < 5000) return;                  // foco y visibilidad llegan juntos
      scVolvio = Date.now(); leerSc(true);
      clearTimeout(scOtra); scOtra = setTimeout(function () { if (ls.get(TOKEN_KEY) && faltaVerSc()) leerSc(true); }, 20000);   // Wix puede tardar unos segundos en verla pagada
    }
    /** Guarda la lista. → false si no trae, o si Wix se leyó ANTES que la ya pintada (otra instancia con lo de hace 2 min): hay que
     *  pedirla fresca. Un «no se guardó» se quita cuando su marca cambia o al minuto. */
    function alLeerSc(j, fresca) {
      var fs = leerSinCanjear(j && j.filas), t = Date.parse(j && j.ahora) || ahoraMs(), w = Date.parse(j && j.leido) || t, n = {}, id;
      if (!fs) return false;
      if (sc && !fresca && (w < sc.wix || t < sc.sello)) return false;   // más vieja que la pintada (la fresca ya viene ordenada por scIni)
      fs.forEach(function (f) { n[f.id] = f.n; });
      for (id in scWix) if (tiene(scWix, id) && !fs.some(function (f) { return f.id === id && f.grupo !== 'no-se-cobra'; })) delete scWix[id];
      for (id in scUi.envios) if (tiene(scUi.envios, id) && !scUi.envios[id].enCurso && (n[id] !== scUi.envios[id].n || Date.now() - scUi.envios[id].ms > 60000)) delete scUi.envios[id];
        else if (tiene(scUi.envios, id) && scUi.envios[id].visto) delete scUi.envios[id];   // ya se leyó con su marca
        else if (tiene(scUi.envios, id) && scUi.envios[id].revisa) { scUi.envios[id].revisa = false; scUi.envios[id].texto = 'No se guardó. Vuelve a intentar.'; }
      tomaQuienes(j.quienes);
      sc = { filas: fs, leido: ahoraMs(), sello: t, wix: w, falla: false };
      pintaSc();
      return true;
    }
    /** Una lista vacía no borra la buena: solo quiere decir que esa vez no se pudo leer. */
    function tomaQuienes(q) { var xs = Array.isArray(q) ? q.filter(function (x) { return typeof x === 'string' && x; }).slice(0, 30) : []; if (xs.length) scQuienes = xs; }
    function leerSc(fresco) {
      if (!ls.get(TOKEN_KEY)) return;
      if (scIni && !fresco && Date.now() - scIni < TIEMPO_FETCH_MS + 5000) { programarSc(5); return; }
      var ini = scIni = Date.now() + Math.random(), seg = 300, otra = false;   // único: una fresca puede salir en el mismo ms que otra
      programarSc(90);                                           // red de seguridad: si la respuesta se pierde, sigue preguntando
      api('sinCanjear', fresco ? { fresco: 1 } : null).then(function (x) {
        if (scIni !== ini) return;                               // salió de la pantalla o hay una más nueva
        if (x.s === 401) { scIni = 0; sesionPerdida(); return; }
        if (x.s === 429) { scIni = 0; clearTimeout(scTimer); scTimer = setTimeout(function () { leerSc(fresco); }, ((x.j && x.j.espera) || 2) * 1000); return; }
        if (x.s === 403 || x.s === 400) seg = 600;               // servidor aún sin publicar: la sección no sale
        else if (x.s !== 200 || !x.j || !x.j.ok) throw new Error('sinCanjear');
        else if (ini < scMarca) { seg = 1; otra = fresco; }      // se marcó una mientras venía: ya es vieja
        else if (alLeerSc(x.j, fresco)) seg = Number(x.j.cadaSeg) || 300;
        else if (leerSinCanjear(x.j.filas)) { seg = 1; otra = true; }   // de una instancia atrasada: se pide fresca
        else throw new Error('sinCanjear sin lista');
        scIni = 0; programarSc(seg, otra);
      }).catch(function () {
        if (scIni !== ini) return;
        scIni = 0; sc = { filas: (sc && sc.filas) || [], leido: (sc && sc.leido) || 0, sello: (sc && sc.sello) || 0, wix: (sc && sc.wix) || 0, falla: true };
        pintaSc(); programarSc(60, fresco);
      });
    }
    function marcarSc(f, datos, intento) {
      if (!intento && scUi.envios[f.id] && scUi.envios[f.id].enCurso) return;
      var tk = ls.get(TOKEN_KEY), di = function (t) { if ($('vivoSinCanjear')) $('vivoSinCanjear').textContent = f.nombre + ': ' + t; };
      var falla = function (t, revisa) {
        var env = scUi.envios[f.id] = { enCurso: false, texto: t, n: f.n, ms: Date.now(), revisa: !!revisa }; di(t); pintaSc();
        setTimeout(function () { if (scUi.envios[f.id] === env) { delete scUi.envios[f.id]; pintaSc(); } }, 61000);
      };
      // Ya quedó guardada, pero la lista que vino no sirve (instancia atrasada o sin lista): se dice y se pide fresca.
      var pideOtra = function (t) { scUi.envios[f.id] = { enCurso: true, visto: t }; pintaSc(); leerSc(true); };
      scUi.envios[f.id] = { enCurso: true }; pintaSc();
      api('sinCanjearMarca', { id: f.id, n: f.n, lugares: entero(f.lugares) || 1, e: datos.e, motivo: datos.motivo, quien: datos.quien }).then(function (x) {
        if (ls.get(TOKEN_KEY) !== tk) return;
        if (x.s === 401) { sesionPerdida(); return; }
        if (x.s === 429 && (intento || 0) < 3) { setTimeout(function () { if (ls.get(TOKEN_KEY) === tk) marcarSc(f, datos, (intento || 0) + 1); }, 700); return; }
        scMarca = Date.now();
        if (x.s === 200 && x.j && x.j.ok) { delete scUi.envios[f.id]; di(datos.e === 'pendiente' ? 'de vuelta en la lista' : 'guardado, no se cobra'); if (!alLeerSc(x.j)) pideOtra('Guardado…'); return; }
        if (x.s === 409 && x.j && x.j.error === 'ya-marcada') { delete scUi.envios[f.id]; di('cambió mientras tanto: revisa cómo quedó'); if (!alLeerSc(x.j)) pideOtra('Revisando…'); return; }
        if (x.s === 409) { falla('Ya tiene muchos cambios: avísale a Olmo.'); return; }
        if (x.s === 404) { delete scUi.envios[f.id]; di('ya no está: Wix la ve pagada o cancelada'); pintaSc(); leerSc(true); return; }
        if (x.s === 400 && x.j && x.j.error === 'quien') { tomaQuienes(x.j.quienes); falla('No se guardó: elige tu nombre de la lista.'); return; }
        falla('No se guardó. Vuelve a intentar.'); leerSc(true);
      }, function () { if (ls.get(TOKEN_KEY) !== tk) return; scMarca = Date.now(); falla('Sin conexión: no se sabe si se guardó. Se está revisando…', true); leerSc(true); });
    }
    // «No se cobra»: motivo y quién, los dos obligatorios. No recuerda quién fue la vez pasada: la compu la usan varias.
    function abrirNoCobra(f) {
      var d = $('dlgNoCobra'); if (!d || typeof d.showModal !== 'function') return;
      scFila = f; scConLista = scQuienes.length > 0; $('ncQuien').textContent = String(f.nombre) + ' · ' + String(f.disciplina).replace(/^Pilates\s+/i, '') + ' · ' + cuandoClase(Date.parse(f.inicio), ahoraMs());
      opcionesNc($('ncMotivos'), 'ncMotivo', Object.keys(MOTIVOS_SC).map(function (k) { return [k, MOTIVOS_SC[k]]; }));
      opcionesNc($('ncNombres'), 'ncNombre', scQuienes.map(function (q) { return [q, q]; }));
      $('ncEscribe').hidden = scConLista; $('ncTexto').value = ''; revisaNc(); d.showModal();
    }
    function cerrarNoCobra() { var d = $('dlgNoCobra'); if (d && d.open && d.close) d.close(); }
    /** Al cerrar (botón, Guardar o Esc) el foco vuelve a su botón, aunque la lista se haya repintado con el diálogo abierto. */
    function alCerrarNc() {
      var f = scFila, n; scFila = null; if (!f || !sc) return;
      n = (scUi.nodos || {})[f.id + '|no']; if (!n || n.disabled) n = $('tSinCanjear');
      if (n && n.focus) try { n.focus({ preventScroll: true }); } catch (_) { /* sin foco */ }
    }
    function opcionesNc(caja, nombre, xs, alCambiar) {
      vaciar(caja);
      xs.forEach(function (x) { var l = el(doc, 'label', 'nc-op'), i = el(doc, 'input'); i.type = 'radio'; i.name = nombre; i.value = x[0]; i.addEventListener('change', alCambiar || revisaNc); l.appendChild(i); l.appendChild(el(doc, 'span', null, x[1])); caja.appendChild(l); });
    }
    function elegidaNc(nombre) { var r = doc.querySelector ? doc.querySelector('input[name="' + nombre + '"]:checked') : null; return r ? r.value : ''; }
    function quienNc() { return scConLista ? elegidaNc('ncNombre') : String($('ncTexto').value || '').trim(); }
    function revisaNc() { $('ncGuardar').disabled = !(elegidaNc('ncMotivo') && quienNc().length > 1); }
    if ($('dlgNoCobra') && $('ncForm')) {
      $('ncTexto').addEventListener('input', revisaNc);
      $('ncCancelar').addEventListener('click', cerrarNoCobra); $('dlgNoCobra').addEventListener('close', alCerrarNc);
      $('ncForm').addEventListener('submit', function (ev) {
        ev.preventDefault(); var f = scFila, m = elegidaNc('ncMotivo'), q = quienNc(); if (!f || !m || !q) return;
        cerrarNoCobra(); marcarSc(f, { e: 'no-se-cobra', motivo: m, quien: q });
      });
    }
    // ---- primeras clases sin marcar (30-dic): su propio sondeo, cada 5 min; se pinta junto con la lista.
    var ppTimer = null, ppPide = 0;
    function programarPp(seg) { clearTimeout(ppTimer); ppTimer = setTimeout(leerPp, Math.max(1, seg) * 1000); }
    function pararPp() { clearTimeout(ppTimer); ppPide++; primerasPend = null; }
    function leerPp(fresco) {
      if (!ls.get(TOKEN_KEY)) return;
      var pide = ++ppPide;
      programarPp(90);
      api('primerasPendientes', fresco === true ? { fresco: 1 } : null).then(function (x) {
        if (ppPide !== pide) return;
        if (x.s === 401) { sesionPerdida(); return; }
        if (x.s === 429) { programarPp((x.j && x.j.espera) || 2); return; }
        if (x.s === 403 || x.s === 400) { programarPp(600); return; }   // servidor sin publicar: el bloque no sale
        var fs = x.s === 200 && x.j && x.j.ok ? leerPrimeras(x.j.filas) : null;
        if (!fs) throw new Error('primerasPendientes');
        primerasPend = { filas: fs, leido: ahoraMs(), falla: false };
        repintar(); programarPp(Number(x.j.cadaSeg) || 300);
      }).catch(function () {
        if (ppPide !== pide) return;
        primerasPend = { filas: (primerasPend && primerasPend.filas) || [], leido: (primerasPend && primerasPend.leido) || 0, falla: true };
        repintar(); programarPp(60);
      });
    }
    // ---- bajas y cambios (O6, 29-dic): su propio sondeo, cada 5 min; al volver de Wix se lee fresca. Mismas reglas que «sin canjear».
    var bj = null, bjTimer = null, bjOtra = null, bjIni = 0, bjMarca = 0, bjWix = {}, bjVolvio = 0, bjPicando = 0, bjFila = null, bjConLista = false, bjUi = { envios: {} };
    var bjManos = { marcar: abrirBaja, corregir: function (f) { marcarBj(f, 'pendiente'); }, aWix: function (f) { bjWix[f.id] = Date.now(); }, repinta: pintaBj };
    function pintaBj() { if (Date.now() - bjPicando < 1500) { setTimeout(pintaBj, 1600); return; } if (!$('vistaLista').hidden) pintarBajas(doc, bj, ahoraMs(), bjUi, bjManos); }
    function programarBj(seg, fresco) { clearTimeout(bjTimer); bjTimer = setTimeout(function () { leerBj(fresco); }, Math.max(1, seg) * 1000); }
    function pararBj() { clearTimeout(bjTimer); clearTimeout(bjOtra); bj = null; bjIni = 0; bjWix = {}; bjVolvio = 0; bjUi = { envios: {} }; cerrarBaja(); pintarBajas(doc, null, ahoraMs(), bjUi, null); }
    function faltaVerBj() { var hay = false, k; for (k in bjWix) if (tiene(bjWix, k)) { if (Date.now() - bjWix[k] > 900000) delete bjWix[k]; else hay = true; } return hay; }
    function alVolverBj() {
      if (!faltaVerBj()) { if (bj && ahoraMs() - bj.leido > 300000) leerBj(); return; }
      if (Date.now() - bjVolvio < 5000) return;                  // foco y visibilidad llegan juntos
      bjVolvio = Date.now(); leerBj(true);
      clearTimeout(bjOtra); bjOtra = setTimeout(function () { if (ls.get(TOKEN_KEY) && faltaVerBj()) leerBj(true); }, 20000);
    }
    /** → false si no trae lista o si Wix se leyó ANTES que la ya pintada (otra instancia atrasada): hay que pedirla fresca. */
    function alLeerBj(j, fresca) {
      var fs = leerBajas(j && j.filas), t = Date.parse(j && j.ahora) || ahoraMs(), w = Date.parse(j && j.leido) || t, id;
      if (!fs || (bj && !fresca && (w < bj.wix || t < bj.sello))) return false;
      for (id in bjWix) if (tiene(bjWix, id) && !fs.some(function (f) { return f.id === id && f.grupo === 'abierta'; })) delete bjWix[id];
      for (id in bjUi.envios) if (tiene(bjUi.envios, id) && bjUi.envios[id].visto) delete bjUi.envios[id];   // ya se leyó con su marca
        else if (tiene(bjUi.envios, id) && bjUi.envios[id].revisa) { bjUi.envios[id].revisa = false; if (fs.some(function (f) { return f.id === id && f.n === bjUi.envios[id].n; })) bjUi.envios[id].texto = 'No se guardó. Vuelve a intentar.'; else delete bjUi.envios[id]; }
      tomaQuienes(j.quienes);
      bj = { filas: fs, leido: ahoraMs(), sello: t, wix: w, falla: false }; pintaBj();
      return true;
    }
    function leerBj(fresco) {
      if (!ls.get(TOKEN_KEY)) return;
      if (bjIni && !fresco && Date.now() - bjIni < TIEMPO_FETCH_MS + 5000) { programarBj(5); return; }
      var ini = bjIni = Date.now() + Math.random(), seg = 300, otra = false;
      programarBj(90);                                           // red de seguridad: si la respuesta se pierde, sigue preguntando
      api('bajasMostrador', fresco ? { fresco: 1 } : null).then(function (x) {
        if (bjIni !== ini) return;                               // salió de la pantalla o hay una más nueva
        if (x.s === 401) { bjIni = 0; sesionPerdida(); return; }
        if (x.s === 429) { bjIni = 0; programarBj((x.j && x.j.espera) || 2, fresco); return; }
        if (x.s === 403 || x.s === 400) seg = 600;               // servidor aún sin publicar: el bloque no sale
        else if (x.s !== 200 || !x.j || !x.j.ok) throw new Error('bajasMostrador');
        else if (ini < bjMarca) { seg = 1; otra = fresco; }      // se marcó una mientras venía: ya es vieja
        else if (alLeerBj(x.j, fresco)) seg = Number(x.j.cadaSeg) || 300;
        else if (leerBajas(x.j.filas)) { seg = 1; otra = true; }
        else throw new Error('bajasMostrador sin lista');
        bjIni = 0; programarBj(seg, otra);
      }).catch(function () {
        if (bjIni !== ini) return;
        bjIni = 0; bj = { filas: (bj && bj.filas) || [], leido: (bj && bj.leido) || 0, sello: (bj && bj.sello) || 0, wix: (bj && bj.wix) || 0, falla: true };
        pintaBj(); programarBj(60, fresco);
      });
    }
    function marcarBj(f, e, quien, intento) {
      if (!intento && bjUi.envios[f.id] && bjUi.envios[f.id].enCurso) return;
      var tk = ls.get(TOKEN_KEY), di = function (t) { if ($('vivoBajas')) $('vivoBajas').textContent = f.nombre + ': ' + t; };
      var falla = function (t, revisa) {
        var env = bjUi.envios[f.id] = { enCurso: false, texto: t, n: f.n, revisa: !!revisa }; di(t); pintaBj();
        setTimeout(function () { if (bjUi.envios[f.id] === env) { delete bjUi.envios[f.id]; pintaBj(); } }, 61000);
      };
      var pideOtra = function (t) { bjUi.envios[f.id] = { enCurso: true, visto: t }; pintaBj(); leerBj(true); };
      bjUi.envios[f.id] = { enCurso: true }; pintaBj();
      api('bajasMostradorMarca', { id: f.id, n: f.n, e: e, quien: quien }).then(function (x) {
        if (ls.get(TOKEN_KEY) !== tk) return;
        if (x.s === 401) { sesionPerdida(); return; }
        if (x.s === 429 && (intento || 0) < 3) { setTimeout(function () { if (ls.get(TOKEN_KEY) === tk) marcarBj(f, e, quien, (intento || 0) + 1); }, 700); return; }
        bjMarca = Date.now();
        if (x.s === 200 && x.j && x.j.ok) { delete bjUi.envios[f.id]; di(e === 'pendiente' ? 'de vuelta en la lista' : 'guardado'); if (!alLeerBj(x.j)) pideOtra('Guardado…'); return; }
        if (x.s === 409 && x.j && x.j.error === 'ya-marcada') { delete bjUi.envios[f.id]; di('ya la marcaron en otra compu: revisa cómo quedó'); if (!alLeerBj(x.j)) pideOtra('Revisando…'); return; }
        if (x.s === 409) { falla('Ya tiene muchos cambios: avísale a Olmo.'); return; }
        if (x.s === 404) { delete bjUi.envios[f.id]; di('ya no está pendiente'); pintaBj(); leerBj(true); return; }
        if (x.s === 400 && x.j && x.j.error === 'quien') { tomaQuienes(x.j.quienes); falla('No se guardó: elige tu nombre de la lista.'); return; }
        falla('No se guardó. Vuelve a intentar.'); leerBj(true);
      }, function () { if (ls.get(TOKEN_KEY) !== tk) return; bjMarca = Date.now(); falla('Sin conexión: no se sabe si se guardó. Se está revisando…', true); leerBj(true); });
    }
    // «Ya quedó» / «Ya no quiere»: pide quién. No recuerda quién fue la vez pasada: la compu la usan varias.
    function abrirBaja(f) {
      var d = $('dlgBaja'); if (!d || typeof d.showModal !== 'function') return;
      bjFila = f; bjConLista = scQuienes.length > 0; $('tBaja').textContent = manoBaja(f); $('bjQuien').textContent = String(f.nombre) + ' · ' + textoBaja(f, ahoraMs()).t;
      $('bjNota').textContent = f.mano === 'ya-no' ? 'Márcalo solo si te lo dijo. Aquí no cambia nada en Wix.' : 'Sale de los pendientes en las dos compus. Queda una semana en «Atendidas», por si hay que corregir.';
      opcionesNc($('bjNombres'), 'bjNombre', scQuienes.map(function (q) { return [q, q]; }), revisaBj);
      $('bjEscribe').hidden = bjConLista; $('bjTexto').value = ''; revisaBj(); d.showModal();
    }
    function cerrarBaja() { var d = $('dlgBaja'); if (d && d.open && d.close) d.close(); }
    function quienBj() { return bjConLista ? elegidaNc('bjNombre') : String($('bjTexto').value || '').trim(); }
    function revisaBj() { $('bjGuardar').disabled = quienBj().length < 2; }
    if ($('dlgBaja') && $('bjForm')) {
      $('bjTexto').addEventListener('input', revisaBj); $('bjCancelar').addEventListener('click', cerrarBaja);
      $('dlgBaja').addEventListener('close', function () {   // el foco vuelve a su botón o, si ya no está, al título
        var f = bjFila, n; bjFila = null; if (!f || !bj) return;
        n = (bjUi.nodos || {})[f.id + '|mano']; if (!n || n.disabled) n = $('tBajas');
        if (n && n.focus) try { n.focus({ preventScroll: true }); } catch (_) { /* sin foco */ }
      });
      $('bjForm').addEventListener('submit', function (ev) { ev.preventDefault(); var f = bjFila, q = quienBj(); if (!f || q.length < 2) return; cerrarBaja(); marcarBj(f, f.mano, q); });
    }
    var menuAbierto = false;   // «Opciones» en celular; se cierra al entrar
    function irLista() { $('vistaClave').hidden = true; $('vistaLista').hidden = false; alerta = ''; avisoSesion = false; ponerTitulo(); menuAbierto = false; menuUi(false); permisoUi(); sonidoUi(); avisosUi(); pintarMedicion(); programarEspera(1); programarSc(2); programarBj(3); programarPp(4); }   // la lista de espera, 1 s después: las llegadas van primero

    function permisoUi() {
      var b = $('permiso'), nota = $('notaPermiso'), probar = $('probar');
      if (!Notif) { b.hidden = true; probar.hidden = true; nota.hidden = false; nota.textContent = TEXTOS.sinNotif; menuUi(); return; }
      var p = Notif.permission;
      b.hidden = p !== 'default'; probar.hidden = p !== 'granted';
      nota.hidden = p !== 'denied'; nota.textContent = p === 'denied' ? TEXTOS.permisoNo : '';
      menuUi();
    }
    /** Celular (Olmo 25-nov): «Opciones» abre y cierra los botones de la barra; con avisos sin activar o bloqueados lleva un punto. */
    function menuUi(abrir) {
      var m = $('menuBarra'), barra = $('barra'); if (!m || !barra) return;
      if (abrir != null) {
        if (barra.classList) barra.classList.toggle('abierta', !!abrir);
        m.setAttribute('aria-expanded', abrir ? 'true' : 'false');
        m.textContent = abrir ? 'Cerrar ▴' : 'Opciones ▾';
      }
      // El punto: falta activar los avisos o están bloqueados (la nota roja queda dentro del menú). En un aparato sin avisos
      // (iPhone en Safari) no: ahí no hay nada que hacer y el punto estaría siempre prendido.
      var falta = !!Notif && (!$('permiso').hidden || Notif.permission === 'denied');
      if (m.classList) m.classList.toggle('alerta', falta);
      m.setAttribute('title', falta ? 'Los avisos de este aparato no están activos' : 'Avisos, sonido, actualizar y salir');
    }
    var sonidoOn = function () { return ls.get(SONIDO_KEY) === '1'; };
    var volumen = function () { return volumenDe(ls.get(VOLUMEN_KEY)); };
    function sonidoUi() {
      var on = sonidoOn(), b = $('sonido'), v = $('volumen');
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      // Encendido pero el navegador aún no deja sonar (recién abierta, sin ningún toque): se dice, no «encendido».
      b.textContent = 'Sonido: ' + (!on ? 'apagado' : sonido.corriendo() ? 'encendido' : 'toca para activar');
      if (v) { v.hidden = !on; v.textContent = 'Volumen: ' + volumen(); }
    }
    var detallado = function () { return ls.get(AVISOS_KEY) !== 'discreto'; };   // con detalle por omisión (Olmo 21-nov, opción 1B)
    function avisosUi() {
      var b = $('avisos'); if (!b) return;
      b.setAttribute('aria-pressed', detallado() ? 'true' : 'false');
      b.textContent = 'Avisos: ' + (detallado() ? 'con detalle' : 'discretos');
    }
    /** ¿Esta pestaña avisa? (candado entre pestañas de la misma compu; si localStorage no sirve, sí). */
    function lider() {
      var ahoraMs = Date.now();
      if (!soyLider(ls.get(LIDER_KEY), miId, ahoraMs)) return false;
      ls.set(LIDER_KEY, JSON.stringify({ id: miId, t: ahoraMs }));
      return true;
    }
    /** `callada`: rehacer el resumen sin sonar (se retiró una llegada). Se guardan las abiertas para poder cerrarlas. */
    function notificar(n, callada) {
      if (!n || !Notif || Notif.permission !== 'granted') return;
      try {
        // Callada solo si el cuenco de verdad suena; si el audio no corre, que suene la del sistema.
        var x = new Notif(n.titulo, { body: n.cuerpo, tag: n.tag || TAG_AVISO, renotify: !callada, requireInteraction: !!n.fija, silent: !!callada || (sonidoOn() && sonido.corriendo()),
          icon: 'https://static.wixstatic.com/media/9d6afa_e930e021d3564d24bc04bdc3e4c172f3~mv2.png/v1/fill/w_192,h_192/favicon.png' });
        x.onclick = function () { try { win.focus(); } catch (_) {} x.close(); };
        vivas = vivas.filter(function (v) { return v.tag !== (n.tag || TAG_AVISO); }).concat({ tag: n.tag || TAG_AVISO, n: x });
      } catch (_) {}
    }
    /** Sin `cuales`, todas. */
    function cerrarNotificaciones(cuales) { vivas = vivas.filter(function (v) { if (cuales && !cuales(v.tag)) return true; try { v.n.close(); } catch (_) {} return false; }); }
    /** Se retiró una llegada (Wix no la marcó, o la quitaron): sale del título y de la notificación del sistema (revisión
     *  21-nov M2). Si quedan otras sin ver, el resumen se rehace sin ella y sin sonar; si no, se cierra. */
    function olvidarAviso(id) {
      delete notificadasSenal[id];
      var antes = sinVer.length;
      sinVer = sinVer.filter(function (t) { return t.id !== id; });
      if (sinVer.length === antes) return;
      ponerTitulo();
      cerrarNotificaciones(function (tag) { return tag !== TAG_ESPERA && tag !== TAG_COACH; });   // la de la lista de espera y la de la coach no son de esta llegada
      if (sinVer.length && lider()) notificar(resumenNotificacion(sinVer, { detallado: detallado() }), true);
    }
    /** Notificación del sistema (solo en segundo plano) de lo que ya trae su detalle. El cuenco va aparte (`tanda`). */
    function avisarNuevas(nuevas) {
      if (!nuevas.length) return;
      nuevas.forEach(function (t) { t.nueva = true; });
      if (!enSegundoPlano(doc)) return;
      // Ya avisadas por la señal (v3) y sin pendiente: se actualiza el resumen, pero no vuelve a sonar la notificación.
      // v3.1: con pendiente también, si la señal ya dijo CUÁL (sus temas); si el detalle dice otra cosa, se rehace sin sonar.
      var yaDichas = nuevas.every(function (t) { return notificadasSenal[t.id] && (t.prioridad !== 1 || notificadasTemas[t.id]); });
      var otraCosa = yaDichas && nuevas.some(function (t) { return notificadasTemas[t.id] && notificadasTemas[t.id] !== resaltado(t, true); });
      sinVer = acumular(sinVer, nuevas);
      ponerTitulo();
      if (otraCosa && lider()) notificar(resumenNotificacion(sinVer, { detallado: detallado() }), true);
      if (yaDichas || !lider()) return;
      notificar(resumenNotificacion(sinVer, { detallado: detallado() }));
    }
    /** v3: la notificación sale YA con lo que trae la señal («Llegó Clienta E. · Reformer 7:30 am · hizo check-in»); si trae
     *  pendiente, la de su detalle (con su propia etiqueta) llega unos segundos después. */
    function avisarPorSenal(ts) {
      if (!ts.length || !enSegundoPlano(doc)) return;
      ts.forEach(function (t) { notificadasSenal[t.id] = 1; t.prioridad = t.senal && t.senal.p ? 1 : 3; if (t.senal && t.senal.temas) notificadasTemas[t.id] = resaltado(t, true); });
      sinVer = acumular(sinVer, ts);
      ponerTitulo();
      if (lider()) notificar(resumenNotificacion(sinVer, { detallado: detallado() }));
    }
    /** Un solo golpe de cuenco por tanda: por las llegadas que salen en recuadro y, con la pestaña en segundo plano, por las
     *  que se notifican; nunca dos veces por la misma (la que esperaba su detalle ya sonó al verse). */
    function tanda(ids) {
      var nuevos = ids.filter(function (id) { return id && !sonaron[id]; });
      nuevos.forEach(function (id) { sonaron[id] = 1; });
      if (nuevos.length && sonidoOn() && lider()) sonido.tocar(volumen());
    }
    // ---- recuadros (Olmo 21-nov: «un recuadro de notificación de "<nombre> hizo check-in"… y pueda levantar la cabeza»)
    function cerrarRecuadro(id) {
      recuadros = id == null ? recuadros.slice(0, RECUADROS_VISIBLES) : recuadros.filter(function (r) { return r.id !== id; });
      pintarRecuadros(doc, recuadros, cerrarRecuadro);
    }
    function ponerRecuadros(ts) {
      var ahora = Date.now();
      ts.slice().reverse().forEach(function (t) {                // vienen de la más nueva a la más vieja: la más nueva queda arriba
        var r = recuadroDe(t), ya = recuadros.filter(function (x) { return x.id === r.id; })[0];
        if (ya) { r.hasta = ya.hasta; r.entra = false; r.hora = ya.hora; recuadros = recuadros.map(function (x) { return x === ya ? r : x; }); return; }   // sin repetir la entrada
        r.hasta = ahora + RECUADRO_MS; r.entra = true; r.hora = t.hora || null;
        recuadros.unshift(r);                                   // la más nueva arriba
      });
      recuadros = ordenRecuadros(recuadros).slice(0, RECUADROS_TOPE);
      pintarRecuadros(doc, recuadros, cerrarRecuadro);
      recuadros.forEach(function (r) { r.entra = false; });
    }
    /** Olmo 23-dic: «una breve notificación cuando vaya un coach a clase que tenga PIN, pero no se haya metido a la página». Un recuadro
     *  por coach al día en esta compu, sin sonido; con la pestaña detrás de Wix, también la notificación del sistema. Si nadie lo
     *  puede ver (pestaña tapada sin permiso de avisos, o que no es la que avisa) no se gasta: espera a que la pantalla se vea. */
    function avisarCoaches() {
      if (!estado || $('vistaLista').hidden) return;
      var hoy = diaDe(ahoraMs()), g = String(ls.get(COACH_KEY) || '').split('|'), vistas = g[0] === hoy ? g.slice(1) : [];
      var xs = recuadrosCoach(estado.proximas, estado.sinPagina, ahoraMs(), vistas);
      if (!xs.length) return;
      var avisa = enSegundoPlano(doc) && !!Notif && Notif.permission === 'granted' && lider();
      if ((doc.hidden || doc.visibilityState === 'hidden') && !avisa) return;
      ls.set(COACH_KEY, [hoy].concat(vistas, xs.map(function (r) { return r.coach; })).join('|'));
      xs.forEach(function (r) { r.hasta = Date.now() + RECUADRO_MS; r.entra = true; });
      recuadros = ordenRecuadros(recuadros.concat(xs)).slice(0, RECUADROS_TOPE);
      pintarRecuadros(doc, recuadros, cerrarRecuadro);
      recuadros.forEach(function (r) { r.entra = false; });
      if (avisa) notificar({ titulo: xs.map(function (r) { return r.coach; }).join(' y '), cuerpo: SIN_ENTRADA + '. ' + xs.map(function (r) { return r.nombre + ' ' + r.linea; }).join(' · '), tag: TAG_COACH }, true);
    }
    /** El detalle llegó después (o se revisó): el recuadro que sigue a la vista dice ya si trae pendiente. */
    function refrescarRecuadros(ts) {
      var cambio = false;
      recuadros = recuadros.map(function (r) {
        var t = ts.filter(function (x) { return x.id === r.id; })[0];
        if (!t) return r;
        // Sin detalle todavía, lo que dijo la señal («trae pendiente», el color) se conserva.
        var n = recuadroDe(!t.detalle && r.senal ? conSenal(t, r.senal) : t);
        if (n.extra === r.extra && n.elemento === r.elemento) return r;
        // El detalle llegó tarde («trae pendiente»): que se alcance a leer (≥ 4 s más).
        cambio = true; n.hora = r.hora; n.hasta = n.extra && n.extra !== r.extra ? Math.max(r.hasta, Date.now() + 4000) : r.hasta; return n;
      });
      if (cambio) pintarRecuadros(doc, recuadros, cerrarRecuadro);
    }
    function conSenal(t, sn) { var o = {}, k; for (k in t) if (Object.prototype.hasOwnProperty.call(t, k)) o[k] = t[k]; o.senal = sn; return o; }
    function quitarRecuadro(id) {
      var antes = recuadros.length;
      recuadros = recuadros.filter(function (r) { return r.id !== id; });
      if (recuadros.length !== antes) pintarRecuadros(doc, recuadros, cerrarRecuadro);
    }
    /** La señal ya sabe que trae pendiente y CUÁL (2.ª escritura del check-in, v3.1): el recuadro que sigue a la vista lo dice
     *  (≥ 4 s más) y, con la pestaña detrás de Wix, la notificación sale otra vez con su detalle (su propia etiqueta). */
    function pendientePorSenal(id, e) {
      var cambio = false, sn = senalDe(e, catalogo);
      if (!sn.e) sn.e = '';
      recuadros = recuadros.map(function (r) {
        if (r.id !== id) return r;
        if (!sn.e && r.senal && r.senal.e) sn.e = r.senal.e;
        var n = recuadroDe({ id: r.id, nombre: r.nombre + (r.inicial ? ' ' + r.inicial : ''), iniciales: r.iniciales, market: r.market, clase: null, senal: sn });
        if (n.extra === r.extra && n.elemento === r.elemento) return r;
        n.linea = r.linea; n.hora = r.hora; n.hasta = Math.max(r.hasta, Date.now() + 4000); cambio = true; return n;
      });
      if (cambio) pintarRecuadros(doc, recuadros, cerrarRecuadro);
      if (deLaSenal[id]) deLaSenal[id].senal = sn;
      // La notificación: la que salió con la señal decía «hizo check-in»; ahora, con su pendiente.
      var t = sinVer.filter(function (x) { return x.id === id && !x.detalle; })[0];
      if (sn.p && t && notificadasSenal[id] && !notificadasTemas[id] && enSegundoPlano(doc)) {
        var o = conSenal(t, sn); o.prioridad = 1;
        sinVer = acumular(sinVer, [o]);
        notificadasTemas[id] = resaltado(o, true) || '⚠';
        if (lider()) notificar(resumenNotificacion(sinVer, { detallado: detallado() }));
      }
    }
    var tarjetaDe = function (id) { return ((estado && estado.tarjetas) || []).some(function (t) { return t.id === id; }); };
    var conDetalle = function (id) { return ((estado && estado.tarjetas) || []).some(function (t) { return t.id === id && !!t.detalle; }); };
    function medir(como, t, extra) {
      var ms = ahoraMs() - Date.parse(t.hora || '');
      if (consola && Number.isFinite(ms)) consola.info('[Mostrador] recuadro por ' + como + ': del check-in al recuadro ' + Math.round(ms) + ' ms' + (extra || ''));
      registrarMedicion(t, como === 'la señal' ? 'senal' : 'lista');
    }
    /** Cronómetro: una fila por recuadro que salió (por la señal o por la lista), con los tramos en hora del servidor. */
    function registrarMedicion(t, via) {
      var cr = cronos[t.id] || null, k = cr && cr.k, llave = t.id + '|' + (k ? k.tr : t.hora);
      if (medidas[llave]) return;
      medidas[llave] = 1;
      var tP = horaServidor();
      var m = { via: via, tramos: tramosMedicion(k, tP, Date.parse(t.hora || '')), inst: cr && cr.i, hora: hora(new Date(tP).toISOString()) };
      // Por la lista con cronómetro: la señal SÍ llegó (pero sin nombre, callada o en otra pestaña); ¿a los cuántos s del toque?
      if (via !== 'senal' && k && cr.visto) m.vistaSenal = cr.visto - (k.tq != null ? k.tq : k.tr);
      mediciones.unshift(m);
      mediciones = mediciones.slice(0, 50);
      if (consola) consola.info('[Mostrador] cronómetro: ' + textoMedicion(m));
      pintarMedicion();
    }
    /** Franja de ?medir=1 (arriba, dentro de la barra): las últimas 5 y «Copiar medición». Sin ?medir=1 no existe. */
    var franja = null;
    function pintarMedicion() {
      if (!MEDIR) return;
      var barra = $('barra');
      if (!franja && barra && doc.createElement) {
        franja = doc.createElement('div'); franja.className = 'medicion'; franja.setAttribute('aria-label', 'Medición de latencia');
        barra.appendChild(franja);
      }
      if (!franja) return;
      vaciar(franja);
      var cab = el(doc, 'div', 'med-cab');
      cab.appendChild(el(doc, 'span', 'med-tit', 'Medición · reloj ±' + (relojPag ? Math.round(relojPag.rtt / 2) : '?') + ' ms · ' + (soyLider(ls.get(LIDER_KEY), miId, Date.now()) ? 'pestaña que avisa' : 'otra pestaña avisa')));
      var b = el(doc, 'button', 'chip-btn med-copiar', 'Copiar medición');
      b.type = 'button';
      if (b.addEventListener) b.addEventListener('click', copiarMedicion);
      cab.appendChild(b);
      franja.appendChild(cab);
      if (!mediciones.length) franja.appendChild(el(doc, 'div', 'med-fila', 'Esperando un check-in de la tablet…'));
      mediciones.slice(0, 5).forEach(function (m) { franja.appendChild(el(doc, 'div', 'med-fila', textoMedicion(m))); });
    }
    function textoParaCopiar() {
      return ['Medición Mostrador · ' + mediciones.length + ' llegadas (la más nueva arriba) · reloj ±' + (relojPag ? Math.round(relojPag.rtt / 2) : '?') + ' ms']
        .concat(mediciones.map(textoMedicion)).join('\n');
    }
    function copiarMedicion() {
      var txt = textoParaCopiar(), ok = function () { var b = franja && franja.querySelector && franja.querySelector('.med-copiar'); if (b) b.textContent = 'Copiado ✓'; };
      try {
        if (win.navigator && win.navigator.clipboard && win.navigator.clipboard.writeText) { win.navigator.clipboard.writeText(txt).then(ok, function () { copiarViejo(txt); ok(); }); return; }
      } catch (_) {}
      copiarViejo(txt); ok();
    }
    function copiarViejo(txt) {
      try {
        var a = doc.createElement('textarea'); a.value = txt; a.setAttribute('readonly', ''); a.style.position = 'fixed'; a.style.opacity = '0';
        doc.body.appendChild(a); a.select(); doc.execCommand('copy'); doc.body.removeChild(a);
      } catch (_) {}
    }
    /** v3: pinta YA el recuadro de cada llegada nueva que trae la señal (sin esperar a «llegadas», que depende de que Bookings
     *  muestre el ATTENDED) y dice si hace falta pedir la lista: sí si alguna es nueva (su renglón y sus pendientes) o no se
     *  pudo armar, o si retiraron una que está en la lista; no si solo trae lo que ya se ve. Sin lista (servidor o documento
     *  viejo): sí, como antes. Una retirada (Wix rechazó el check-in, o lo quitaron) quita su recuadro. */
    function procesarSenal(ll) {
      var xs = entradasSenal(ll, ahoraMs());
      if (!xs) { reintentosCambio = REINTENTOS_CAMBIO; return true; }
      var falta = false, nuevos = [], ya = Date.now(), repinta = false;
      xs.forEach(function (e) {
        var enLista = tarjetaDe(e.id), ts = Date.parse(e.ts);
        // Cronómetro: el de su llegada más nueva, y cuándo la vio esta pantalla (hora del servidor).
        if (!e.x && e.k && (!cronos[e.id] || cronos[e.id].k.tr < e.k.tr)) cronos[e.id] = { k: e.k, i: e.i, visto: horaServidor() };
        if (e.x) {
          // Ya vista (la señal la trae 3 min), o de antes de su último check-in (otra instancia la reescribió): nada.
          if (ts <= (retiradas[e.id] || 0) || ts < (anuncioTs[e.id] || 0)) return;
          retiradas[e.id] = ts;
          if (e.f) silencio[e.id] = ts;
          quitarRecuadro(e.id); delete anunciadas[e.id]; delete esperadas[e.id]; olvidarAviso(e.id);
          if (deLaSenal[e.id]) { delete deLaSenal[e.id]; repinta = true; }   // revisión 23-nov: ni punto verde ni fuera del gris «aún no llegan»
          if (provisionales[e.id]) { delete provisionales[e.id]; repinta = true; }   // v3.1: su renglón provisional también se va
          delete notificadasTemas[e.id];
          if (enLista) { falta = true; reintentosCambio = REINTENTOS_CAMBIO; }
          return;
        }
        if (ts <= (retiradas[e.id] || 0)) return;                    // de antes de su retirada (la reescribió otra instancia)
        if (!enLista && ts <= (confirmadas[e.id] || 0)) return;      // M1: ya se confirmó y se fue de la lista (quitada en el panel)
        // Latencia (21-nov noche): la marcan OTRA VEZ tras quitarla (su retirada es más nueva que su último anuncio). Aunque
        // siga en la lista (Bookings aún no refleja el «quitar»), es una llegada nueva: recuadro otra vez.
        var otraVez = retiradas[e.id] && ts > retiradas[e.id] && (anuncioTs[e.id] || 0) <= retiradas[e.id];
        anuncioTs[e.id] = Math.max(anuncioTs[e.id] || 0, ts);
        if (otraVez) delete anunciadas[e.id];
        if (!otraVez && (enLista || anunciadas[e.id])) {
          if ((e.p || e.q) && !conDetalle(e.id)) { pendientePorSenal(e.id, e); if (ponerProvisional(e, senalDe(e, catalogo))) repinta = true; }
          if (!enLista) { falta = true; esperadas[e.id] = esperadas[e.id] || ya; }
          return;
        }
        // Un reintento de la cola tras una falla pasajera: sin recuadro, cuenco ni notificación; UNA lectura de la lista (si ya
        // entró, su recuadro sale por ahí). Sin `esperadas`: no se relee cada 2–8 s mientras Wix sigue caído.
        // Latencia (21-nov noche): con `ok` el servidor ya marcó en Wix (lo escribe DESPUÉS de marcar): sí sale su recuadro.
        if (silencio[e.id] && ts - silencio[e.id] < SILENCIO_MS && !e.ok) { falta = true; return; }
        delete silencio[e.id];
        var t = deSenal(e, estado, catalogo, directorio && directorio.ids);
        if (t) { anunciadas[e.id] = ya; nuevos.unshift(t); deLaSenal[e.id] = t; ponerProvisional(e, t.senal); repinta = true; }   // repinta: el punto verde pasa a ella   // la lista viene de la más vieja a la más nueva
        esperadas[e.id] = esperadas[e.id] || ya;
        falta = true;
      });
      if (nuevos.length) {
        ponerRecuadros(nuevos);
        tanda(nuevos.map(function (t) { return t.id; }));
        avisarPorSenal(nuevos);
        nuevos.forEach(function (t) { medir('la señal', t, ' (la señal tardó ' + (Date.now() - inicioSenal) + ' ms)'); });
      }
      if (repinta) repintar();
      return falta;
    }
    setInterval(function () {                                   // vencen a los ~8 s; un vistazo cada segundo
      if (!recuadros.length) return;
      var ahora = Date.now(), antes = recuadros.length;
      // Los que esperan detrás del «+N» no vencen sin haberse visto: su reloj empieza cuando suben a la vista.
      recuadros.forEach(function (r, i) { if (i >= RECUADROS_VISIBLES) r.hasta = Math.max(r.hasta, ahora + RECUADRO_MS); });
      recuadros = recuadros.filter(function (r) { return r.hasta > ahora; });
      tics++;
      if (recuadros.length !== antes) pintarRecuadros(doc, recuadros, cerrarRecuadro);
      else if (tics % 5 === 0) horasAlDia();                    // «hace N s» al día cada 5 s
    }, 1000);
    var tics = 0;
    function sesionPerdida() {
      ls.del(TOKEN_KEY); alerta = 'Contraseña'; ponerTitulo();
      if (!avisoSesion && enSegundoPlano(doc)) { avisoSesion = true; notificar({ titulo: 'Mostrador: pide la contraseña otra vez', cuerpo: 'Ya no se están viendo las llegadas.', tag: TAG_AVISO }); }
      irClave(TEXTOS.otraVez); doc.title = tituloDe(tituloBase, 0, alerta);
    }

    // Reloj del sondeo: en el Worker (no lo frena la pestaña oculta) o, si no carga, setTimeout.
    try {
      if (typeof win.Worker === 'function') {
        worker = new win.Worker('mostrador.worker.js');
        worker.onmessage = function () { tic(); };
        worker.onerror = function () { worker = null; if (tocaba) programar(Math.max(1, (tocaba - Date.now()) / 1000)); };
      }
    } catch (_) { worker = null; }
    var tocaRepaso = false;                                     // el tic que viene es el del repaso (no el de la señal)
    function programar(seg) {
      var ms = Math.max(0.3, seg) * 1000;
      clearTimeout(timer); tocaba = Date.now() + ms; tocaRepaso = false;
      if (worker) { try { worker.postMessage(ms); return; } catch (_) { worker = null; } }
      timer = setTimeout(tic, ms);
    }
    /** Qué toca: la lectura de la lista tras la señal, el repaso de `llegadas` (cada 30 s, o el que diga el servidor) o la
     *  señal. Mientras corre un «llegadas» (en vivo, 3–8 s con la revisión), la señal SIGUE (v3): el recuadro no espera.
     *  La señal solo la lee la pestaña que avisa: con dos pestañas en la misma compu (mismo token e IP) no chocan con el
     *  tope del servidor ni duplican lecturas; la otra solo pinta con el repaso. */
    function tic() {
      var repaso = !senalSeg || tocaRepaso || Date.now() >= proximoRepaso - 300;
      // Si a la señal ya le toca, va A LA PAR de la lista: las relecturas (hasta ~6 s) no la frenan.
      var senalToca = !!senalSeg && !cargandoSenal && Date.now() - inicioSenal >= senalSeg * 1000 - 300;
      if (!cargando && (pideFresco || repaso)) { cargar(pideFresco ? { fresco: senalVista || 1 } : null); if (senalToca && leeSenal()) consultarSenal(); return; }
      if (senalSeg && leeSenal()) return consultarSenal();
      if (!cargando) alRepaso();
    }
    /** ¿Esta pestaña lee la señal? La que avisa y, latencia (21-nov noche), también la que está A LA VISTA: con dos pestañas,
     *  la que se ve ya no espera al repaso de 30 s para sacar sus recuadros (el tope del servidor es 1 cada 1 s; un 429
     *  solo la recorre 1 s). La oculta que no avisa sigue sin leerla. */
    function leeSenal() { return lider() || !enSegundoPlano(doc); }
    function alRepaso() { programar(Math.max(0.5, (proximoRepaso - Date.now()) / 1000)); tocaRepaso = true; }
    /** Ms hasta la siguiente señal, a ritmo fijo de inicio a inicio (antes: 3 s DESPUÉS de cada respuesta, ~3.5 s reales). */
    function msHastaSenal() { return inicioSenal ? Math.max(500, inicioSenal + senalSeg * 1000 - Date.now()) : senalSeg * 1000; }
    /** La primera lectura de la lista tras la señal, en cuanto el tope del servidor (1 «llegadas» cada 2 s) lo deja; las
     *  relecturas (Bookings aún no muestra el ATTENDED), a los 2.1 s. */
    function esperaFresco() { return !intento ? Math.max(0.3, (inicioLlegadas + 2050 - Date.now()) / 1000) : ESPERAS_FRESCO[Math.min(intento, ESPERAS_FRESCO.length) - 1]; }
    function siguiente() {
      if (pideFresco && !cargando) return programar(esperaFresco());
      var ms = msHastaSenal();
      if (!senalSeg || (!cargando && proximoRepaso - Date.now() <= ms)) return alRepaso();
      programar(ms / 1000);
    }
    function consultarSenal() {
      if (cargandoSenal) return;
      if (!ls.get(TOKEN_KEY)) { irClave(); return; }
      cargandoSenal = true; inicioSenal = Date.now();
      var yaMismo = false;
      api('senal', null, TIEMPO_SENAL_MS)
        .then(function (x) {
          if (x.s === 401 || x.s === 403) { sesionPerdida(); return; }
          if (x.s === 429) { programar((x.j && x.j.espera) || 1); return; }
          if (x.s !== 200 || !x.j || !x.j.ok) throw new Error('senal');
          if (fallasSenal >= 3) red(true, 'Conectado de nuevo');
          fallasSenal = 0;
          var v = typeof x.j.v === 'string' ? x.j.v : null;
          if (v && v !== senalVista) {
            // La primera lectura solo fija la base, salvo que la señal sea de justo antes (o después) de la última lista.
            var nueva = senalVista != null || !(Date.parse(v.split('~')[0]) < ahoraServidor - 5000);
            senalVista = v;
            // v3: el recuadro sale AQUÍ, con lo que trae la señal; la lista se pide solo si hace falta.
            if (nueva && procesarSenal(x.j.ll)) { pideFresco = true; intento = 0; yaMismo = true; }
          }
          if (!yaMismo || cargando) siguiente();
        })
        .catch(function () {
          fallasSenal++;
          if (fallasSenal >= 3) red(false, 'Sin conexión con Wix · reintentando');
          programar(fallasSenal <= 2 ? 1 : Math.min(ESPERA_ERROR_SEG, 3 * fallasSenal));   // una falla suelta: otra vez en 1 s
        })
        .then(function () { cargandoSenal = false; if (yaMismo && !cargando) tic(); });   // «llegadas» YA, no en el siguiente tic
    }
    function cargar(opc) {
      if (cargando) return;
      if (!ls.get(TOKEN_KEY)) { irClave(); return; }
      cargando = true; inicioLlegadas = Date.now();
      // `fresco`: la versión de la señal que se vio (el servidor salta su caché solo si es de antes) o 1 («Actualizar»).
      var fresco = !!(opc && opc.fresco), datos = {};
      if (estado && estado.cursor) datos.desde = estado.cursor;
      if (estado && estado.rezago) datos.rezago = 1;
      if (fresco) datos.fresco = typeof opc.fresco === 'string' ? opc.fresco : 1;
      // La revisión (¿ya se cerró en Wix?) no va en la lectura por la señal: esa es solo para el recuadro.
      if (estado && typeof datos.fresco !== 'string') { var rv = idsRevisar(bloques(estado.tarjetas, ahoraMs())); if (rv.length) datos.revisar = rv; }
      // v3.1: las que tiene SIN detalle (si Bookings las mostró tarde, el cursor ya pasó y el servidor no las calculaba) y,
      // una vez, el catálogo para traducir los temas de la señal.
      if (estado && typeof datos.fresco !== 'string') {
        // Revisión 2 (4-dic): también las que traen `agendoPend` (su 💳 no se pudo leer: el servidor reintenta el aviso).
        var sd = estado.tarjetas.filter(function (t) { return t.id && (!t.detalle || !!t.detalle.agendoPend); }).map(function (t) { return t.id; }).slice(0, 24);
        if (sd.length) datos.detalle = sd;
      }
      if (!catalogo) datos.catalogo = 1;
      datos.turno = 1;                                          // Olmo 23-nov: «Faltan por llegar» con todo el turno
      api('llegadas', datos)
        .then(function (x) {
          if (x.s === 401 || x.s === 403) { sesionPerdida(); return; }
          if (x.s === 429) { cargando = false; programar((x.j && x.j.espera) || 2); return; }
          if (x.s !== 200 || !x.j || !x.j.ok) { red(false, 'Sin conexión con Wix · reintento en ' + ESPERA_ERROR_SEG + ' s'); errorLista(); return; }
          if (x.j.token) ls.set(TOKEN_KEY, x.j.token);
          var r = combinar(estado, x.j);
          estado = r.estado; ultimaCarga = Date.now(); ahoraServidor = Date.parse(x.j.ahora) || Date.now();
          directorio = alDirectorio(directorio, estado);
          if (x.j.catalogo) catalogo = leerCatalogo(x.j.catalogo) || catalogo;
          estado.tarjetas.forEach(function (t) { if (t.id && t.detalle) confirmadas[t.id] = Math.max(confirmadas[t.id] || 0, ahoraServidor); });
          limpiarProvisionales();
          desfase = Math.abs(ahoraServidor - Date.now()) > 5000 ? ahoraServidor - Date.now() : 0;   // < 5 s: es la red, no el reloj
          // Lo que ya salió por la señal no se anuncia otra vez (su recuadro se completa con el detalle, abajo).
          var conRecuadro = r.llegaron.filter(function (t) { return vaRecuadro(t, x.j.ahora) && !anunciadas[t.id]; });
          if (conRecuadro.length) { ponerRecuadros(conRecuadro); conRecuadro.forEach(function (t) { medir('«llegadas»', t); }); }
          refrescarRecuadros(estado.tarjetas);
          avisarNuevas(r.nuevas);
          tanda(conRecuadro.map(function (t) { return t.id; }).concat(enSegundoPlano(doc) ? r.nuevas.map(function (t) { return t.id; }) : []));
          pintar(doc, estado, ahoraMs(), listaProv(), listaRecientes());
          avisarCoaches();
          // Tras la señal: si todavía no se ve a nadie nuevo (el ATTENDED de Wix va detrás de la señal), otra vez en 2.1 s.
          if (fresco) siguienteFresco(r.cambio);
          var s = x.j.sondeo || { activo: true, esperaSeg: 15 };
          senalSeg = s.activo && Number(s.senalSeg) > 0 ? Number(s.senalSeg) : 0;
          proximoRepaso = Date.now() + Math.max(2, Number(s.esperaSeg) || 15) * 1000;
          if (Object.keys(estado.esperan || {}).length) proximoRepaso = Math.min(proximoRepaso, Date.now() + DETALLE_PRONTO_SEG * 1000);
          red(true, 'Actualizado ' + hora(x.j.ahora) + (s.activo ? (senalSeg ? ' · al instante' : '') : ' · sin clases ahora, reviso cada ' + Math.round(s.esperaSeg / 60) + ' min'), !s.activo);
          cargando = false;
          siguiente();
        })
        .catch(function () { red(false, 'Sin internet · reintento en ' + ESPERA_ERROR_SEG + ' s'); errorLista(); })
        .then(function () { cargando = false; });
    }
    /** Falló «llegadas»: la lista se reintenta en 30 s, pero la SEÑAL sigue a su ritmo (latencia 21-nov noche: antes un
     *  502 o un corte de 20 s de la lista también paraba la señal 30 s y los recuadros esperaban). */
    function errorLista() {
      pideFresco = false; cargando = false;
      proximoRepaso = Date.now() + ESPERA_ERROR_SEG * 1000;
      if (senalSeg) siguiente(); else programar(ESPERA_ERROR_SEG);
    }
    /** Tras una lectura «fresca» por la señal: ¿otra? Sí mientras falte en la lista una llegada que trajo la señal (2.1, 3, 5 y
     *  8 s: ≈ 18 s tras la primera, M3) o, si no trajo ninguna nueva, hasta 3 veces mientras nada cambie. */
    function siguienteFresco(cambio) {
      var ya = Date.now(), quedan = 0;
      for (var id in esperadas) if (Object.prototype.hasOwnProperty.call(esperadas, id)) {
        if (tarjetaDe(id) || ya - esperadas[id] > ESPERADA_MS) delete esperadas[id]; else quedan++;
      }
      var otra = quedan ? intento < ESPERAS_FRESCO.length : !cambio && reintentosCambio > 0;
      if (otra && !quedan) reintentosCambio--;
      if (otra) { intento++; pideFresco = true; } else { pideFresco = false; intento = 0; reintentosCambio = 0; esperadas = {}; }
    }
    // Vigía (cada 30 s): si el sondeo se atrasó (consulta colgada, Worker muerto, compu dormida), se dice y se reintenta.
    setInterval(function () {
      if (!ls.get(TOKEN_KEY) || !tocaba) return;
      if (cargando && Date.now() - inicioLlegadas > TIEMPO_FETCH_MS + 5000) cargando = false;    // red de seguridad
      if (cargandoSenal && Date.now() - inicioSenal > TIEMPO_SENAL_MS + 5000) cargandoSenal = false;
      if (atrasado(Date.now(), tocaba)) {
        red(false, TEXTOS.atrasada + ' ' + (ultimaCarga ? hora(new Date(ultimaCarga).toISOString()) : 'que se abrió') + ' · reintentando');
        cargar();
      }
    }, 30000);
    // Cuando una clase termina, sus pendientes pasan solos de «Van llegando» a «Se van yendo» (y a los 45 min salen).
    setInterval(function () { if (estado && !$('vistaLista').hidden) { limpiarProvisionales(); pintar(doc, estado, ahoraMs(), listaProv(), listaRecientes()); avisarCoaches(); } if (esp) pintaEspera(); }, 15000);

    $('formClave').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var clave = $('clave').value, b = $('entrar');
      if (!clave) return;
      b.disabled = true; $('errorClave').textContent = '';
      api('entrar', { clave: clave, dispositivo: 'mostrador' })
        .then(function (x) {
          if (x.s === 200 && x.j && x.j.token) { ls.set(TOKEN_KEY, x.j.token); $('clave').value = ''; irLista(); cargar(); return; }
          $('errorClave').textContent = x.s === 401 ? TEXTOS.clave : x.s === 429 ? TEXTOS.muchos : x.s === 503 ? TEXTOS.cerrado : TEXTOS.red;
        })
        .catch(function () { $('errorClave').textContent = TEXTOS.red; })
        .then(function () { b.disabled = false; });
    });
    $('permiso').addEventListener('click', function () {
      sonido.preparar();
      if (!Notif) return;
      var p = Notif.requestPermission(function () { permisoUi(); });   // Safari viejo usa el callback
      if (p && typeof p.then === 'function') p.then(permisoUi, permisoUi);
    });
    $('probar').addEventListener('click', function () {
      sonido.preparar();
      notificar({ titulo: 'Llegó Clienta A. · Reformer 7:30 am', cuerpo: (detallado() ? '💳 pago pendiente' : '⚠ trae pendiente') + ' (aviso de prueba)', tag: TAG_AVISO });
      ponerRecuadros([{ id: 'prueba', nombre: 'Clienta Ejemplo', iniciales: 'CE', origen: 'tablet', clase: { disciplina: 'Pilates Reformer', inicio: new Date().toISOString() },
        detalle: { elemento: 'FUEGO', pendientes: [{ tema: 'Aviso de prueba' }], insignias: [] } }]);
      if (sonidoOn()) sonido.tocar(volumen());
    });
    $('sonido').addEventListener('click', function () {
      var on = !sonidoOn();
      if (on) { ls.set(SONIDO_KEY, '1'); sonido.preparar(); sonido.tocar(volumen()); } else ls.del(SONIDO_KEY);
      sonidoUi();
    });
    if ($('volumen')) $('volumen').addEventListener('click', function () {   // bajo → medio → alto → bajo (se oye al cambiar)
      var orden = ['bajo', 'medio', 'alto'], v = orden[(orden.indexOf(volumen()) + 1) % orden.length];
      ls.set(VOLUMEN_KEY, v); sonido.preparar(); sonido.tocar(v); sonidoUi();
    });
    if ($('avisos')) $('avisos').addEventListener('click', function () {
      if (detallado()) ls.set(AVISOS_KEY, 'discreto'); else ls.del(AVISOS_KEY);
      avisosUi();
    });
    if ($('clasesEspera')) {
      $('clasesEspera').addEventListener('pointerdown', function () { espPicando = Date.now(); });
      $('clasesEspera').addEventListener('click', function () { espPicando = 0; }, true);   // en captura: antes que el botón, para que «Guardando…» salga ya
    }
    if ($('gruposSinCanjear')) {
      $('gruposSinCanjear').addEventListener('pointerdown', function () { scPicando = Date.now(); });
      $('gruposSinCanjear').addEventListener('click', function () { scPicando = 0; }, true);
    }
    if ($('gruposBajas')) {
      $('gruposBajas').addEventListener('pointerdown', function () { bjPicando = Date.now(); });
      $('gruposBajas').addEventListener('click', function () { bjPicando = 0; }, true);
    }
    if ($('btnSinCanjear')) $('btnSinCanjear').addEventListener('click', function () { plegarSc(!scUi.plegada); });
    if ($('chipSinCanjear')) $('chipSinCanjear').addEventListener('click', function () {
      if (scUi.plegada) plegarSc(false);   // el contador lleva a verlas
      var s = $('secSinCanjear'), quieto = win.matchMedia && win.matchMedia('(prefers-reduced-motion:reduce)').matches;
      if ($('barra') && s.style) s.style.scrollMarginTop = (($('barra').offsetHeight || 64) + 12) + 'px';   // la barra puede medir 1, 2 o 3 renglones
      if (s.scrollIntoView) s.scrollIntoView({ behavior: quieto ? 'auto' : 'smooth', block: 'start' });
      if ($('tSinCanjear').focus) $('tSinCanjear').focus({ preventScroll: true });
    });
    if ($('menuBarra')) $('menuBarra').addEventListener('click', function () { menuAbierto = !menuAbierto; menuUi(menuAbierto); });
    $('actualizar').addEventListener('click', function () { sonido.preparar(); leerEspera(true); leerSc(true); leerBj(true); leerPp(true); cargar({ fresco: 1 }); });   // a mano: sin la caché de 10 s
    // Leyenda de íconos (Olmo 23-nov): plegable; esta compu recuerda si la dejaron abierta.
    var leyendaUi = function (abierta) {
      var b = $('btnLeyenda'), c = $('leyenda');
      if (!b || !c) return;
      c.hidden = !abierta;
      b.setAttribute('aria-expanded', abierta ? 'true' : 'false');
      b.textContent = '¿Qué significa cada ícono? · ' + (abierta ? 'Ocultar' : 'Ver');
    };
    leyendaUi(ls.get(LEYENDA_KEY) === '1');
    if ($('btnLeyenda')) $('btnLeyenda').addEventListener('click', function () {
      var abrir = $('leyenda').hidden;
      if (abrir) ls.set(LEYENDA_KEY, '1'); else ls.del(LEYENDA_KEY);
      leyendaUi(abrir);
    });
    panelAccesos(win, api, function () { ls.del(TOKEN_KEY); irClave(TEXTOS.otraVez); });
    $('salir').addEventListener('click', function () { ls.del(TOKEN_KEY); irClave(''); });
    var alVolver = function () {
      if (enSegundoPlano(doc)) return;
      sinVer = []; ponerTitulo(); permisoUi();   // por si cambiaron el permiso de avisos en los ajustes del navegador
      if (ls.get(TOKEN_KEY) && Date.now() - ultimaCarga > 10000) cargar();
      if (ls.get(TOKEN_KEY) && esp && ahoraMs() - esp.leido > 60000) leerEspera();
      if (ls.get(TOKEN_KEY)) alVolverBj();
      if (ls.get(TOKEN_KEY) && primerasPend && ahoraMs() - primerasPend.leido > 300000) leerPp();
      if (ls.get(TOKEN_KEY)) alVolverSc();                       // volvió de canjear: que se quite ya
    };
    doc.addEventListener('visibilitychange', alVolver);
    win.addEventListener('focus', alVolver);
    // Al cerrar la pestaña suelta el candado de avisos (la otra pestaña toma el relevo sin esperar 90 s).
    win.addEventListener('pagehide', function () { try { var v = JSON.parse(ls.get(LIDER_KEY) || 'null'); if (v && v.id === miId) ls.del(LIDER_KEY); } catch (_) {} });
    // Audio: con el sonido encendido, el contexto se crea al arrancar (queda suspendido hasta el primer gesto) y CUALQUIER
    // gesto lo activa: un clic, un toque o una tecla (teclear la contraseña y dar Enter también cuenta). Mientras no corra,
    // el botón dice «Sonido: toca para activar».
    var alGesto = function () { if (sonidoOn() && !sonido.corriendo()) sonido.preparar(); };
    ['pointerdown', 'keydown', 'click'].forEach(function (e) { doc.addEventListener(e, alGesto, true); });
    if (sonidoOn()) sonido.asegurar();

    if (ls.get(TOKEN_KEY)) { irLista(); cargar(); } else irClave('');
  }

  raiz.HeraMostrador = { pinNuevo: pinNuevo, combinar: combinar, resumenNotificacion: resumenNotificacion, acumular: acumular, nombreCorto: nombreCorto,
    soyLider: soyLider, atrasado: atrasado, tituloDe: tituloDe, conTiempo: conTiempo, pintar: pintar, enSegundoPlano: enSegundoPlano,
    temaDe: temaDe, bloques: bloques, textosLista: textosLista, ligaDe: ligaDe, agrupar: agrupar, cuentaGrupo: cuentaGrupo, avisoTablet: avisoTablet,
    entradasSenal: entradasSenal, deSenal: deSenal, alDirectorio: alDirectorio, cronoDe: cronoDe, muestraReloj: muestraReloj, mejorReloj: mejorReloj,
    tramosMedicion: tramosMedicion, textoMedicion: textoMedicion, conProvisionales: conProvisionales, temasDeCodigos: temasDeCodigos, leerCatalogo: leerCatalogo,
    detalleProvisional: detalleProvisional, senalDe: senalDe, DESTINOS: DESTINOS, idsRevisar: idsRevisar, finClase: finClase, pastillasDe: pastillasDe, metaDe: metaDe,
    etiquetaAviso: etiquetaAviso, recuadroDe: recuadroDe, vaRecuadro: vaRecuadro, pintarRecuadros: pintarRecuadros,
    recetaCuenco: recetaCuenco, muestrasCuenco: muestrasCuenco, VOLUMENES: VOLUMENES, CUENCO: CUENCO,
    puntosLlegada: puntosLlegada, marcasDeDetalle: marcasDeDetalle, datosGlobo: datosGlobo, textoGlobo: textoGlobo, histDe: histDe, resumenHist: resumenHist, conMarcasPrevias: conMarcasPrevias, pintarGlobo: pintarGlobo, cuandoClase: cuandoClase, marcasDe: marcasDe, textoSaldo: textoSaldo, esPrimera: esPrimera, porMarcarMuestra: porMarcarMuestra, botonesMuestra: botonesMuestra,
    esAgendo: esAgendo, infoMuestra: infoMuestra, textoChipMuestra: textoChipMuestra, fechaSemana: fechaSemana, RAZONES: RAZONES, submenuMuestra: function () { return submenuMuestra; },
    porConfirmarMarket: porConfirmarMarket, marketHecho: marketHecho, botonesMarket: botonesMarket, dondeMarket: dondeMarket,
    marketLocales: marketLocales, editandoMarket: editandoMarket, fijarAlMarcarMarket: function (f) { alMarcarMarket = f; }, esFitpass: esFitpass, FITPASS_ASISTENCIAS: FITPASS_ASISTENCIAS, ligaGHL: ligaGHL, ordenProximas: ordenProximas, porLlegarConTema: porLlegarConTema, ordenRecuadros: ordenRecuadros, RECUADRO_MS: RECUADRO_MS, RECUADROS_VISIBLES: RECUADROS_VISIBLES,
    leerClasesEspera: leerClasesEspera, pintarEspera: pintarEspera, nuevasEspera: nuevasEspera, avisoEspera: avisoEspera, textoPaso: textoPaso, ordenEspera: ordenEspera,
    leerSinPagina: leerSinPagina, coachesSinPagina: coachesSinPagina, recuadrosCoach: recuadrosCoach, pintarProximas: pintarProximas, COACH_KEY: COACH_KEY,
    leerSinCanjear: leerSinCanjear, pintarSinCanjear: pintarSinCanjear, textoSinCanjear: textoSinCanjear, cuentaSinCanjear: cuentaSinCanjear,
    leerBajas: leerBajas, pintarBajas: pintarBajas, textoBaja: textoBaja,
    apiUrl: apiUrl, hora: hora, claseCorta: claseCorta, TEXTOS: TEXTOS, TOKEN_KEY: TOKEN_KEY, TAG_PENDIENTE: TAG_PENDIENTE, TAG_AVISO: TAG_AVISO };
  if (raiz.document && raiz.location && raiz.fetch && !raiz.HeraMostradorSinArranque) {
    if (raiz.document.readyState === 'loading') raiz.document.addEventListener('DOMContentLoaded', function () { arrancar(raiz); });
    else arrancar(raiz);
  }
})(typeof window !== 'undefined' ? window : this);
