/* 📔 MI DIARIO — motor de datos: abrir rápido, guardar al momento y no perder ni pisar nada.

   1. Copia del aparato (IndexedDB «mi-diario-2», cajón «copia»): los textos se guardan CIFRADOS (AES-256). La llave no está en el
      aparato: la da Supabase (diario_abrir) solo con la sesión de Google abierta y la contraseña del diario bien puesta. Por eso, sin
      conexión no se puede leer el diario, pero sí escribir.
   2. Al abrir se pide solo lo que ha cambiado desde la última vez (diario_sync, con un número «rev» que sube con cada cambio).
   3. Guardar apunta el cambio en la «cola» del aparato (cifrada) y ya está: la red va por detrás. Si no hay conexión, espera.
   4. Al enviar se mira cómo está la entrada en la nube. Si otro aparato (o Claude) la ha cambiado mientras tanto, se juntan los dos
      cambios (junta_): de una entrada solo se envían los datos que he cambiado yo, y del texto no se tira nada.
   Las fotos originales van aparte, a Drive (subirPendientes, en app.js), cuando su entrada ya está en la nube. */
'use strict';
var COLS = ['diario_id', 'fecha', 'titulo', 'texto', 'etiquetas', 'lugar', 'lat', 'lng', 'animo', 'favorita', 'personas', 'viaje_id', 'enlace'];
var MOTOR = { rev: 0, llave: null, sinRed: false, enviando: null, trayendo: null, traidoEn: 0, error: '', espera: 0, reloj: null, sucio: false, abierto: false };
var COLA = {};   // id de la entrada → { id, nueva, v: {lo que cambia}, antes: {cómo estaba}, fotos, quita, orden, n, hora }

/* ---------- Almacén del aparato ---------- */
var ALM_ = null;
function alm(op, tienda, x) {
  if (!ALM_) {
    ALM_ = new Promise(function (ok, ko) {
      var r = indexedDB.open('mi-diario-2', 1);
      r.onupgradeneeded = function () { ['copia', 'cola', 'llaves'].forEach(function (t) { r.result.createObjectStore(t, { keyPath: 'id' }); }); };
      r.onsuccess = function () { r.result.onversionchange = function () { r.result.close(); ALM_ = null; }; ok(r.result); };
      r.onerror = function () { ko(r.error); };
    });
    ALM_.catch(function () { ALM_ = null; });
  }
  return ALM_.then(function (db) {
    return new Promise(function (ok, ko) {
      var lee = op === 'get' || op === 'getAll', tx = db.transaction(tienda, lee ? 'readonly' : 'readwrite'), rq = op === 'getAll' || op === 'clear' ? tx.objectStore(tienda)[op]() : tx.objectStore(tienda)[op](x);
      tx.oncomplete = function () { ok(rq.result); };   // hasta aquí no está de verdad en el disco
      tx.onerror = tx.onabort = function () { ko(tx.error || new Error('El aparato no deja guardar')); };
    });
  });
}
function cifra(llave, x) {
  var iv = crypto.getRandomValues(new Uint8Array(12));
  return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, llave, new TextEncoder().encode(JSON.stringify(x))).then(function (c) { return { iv: iv, c: c }; });
}
function descifra(llave, r) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv }, llave, r.c).then(function (b) { return JSON.parse(new TextDecoder().decode(b)); }); }
function llaveDe(b64) { return crypto.subtle.importKey('raw', Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); }), 'AES-GCM', false, ['encrypt', 'decrypt']); }
/* La cola tiene que poder escribirse sin conexión: su llave sí está en el aparato, pero no se puede sacar de él */
var LLAVE_COLA_ = null;
function llaveCola() {
  return LLAVE_COLA_ || (LLAVE_COLA_ = alm('get', 'llaves', 'cola').then(function (r) {
    if (r) return r.k;
    return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']).then(function (k) { return alm('put', 'llaves', { id: 'cola', k: k }).then(function () { return k; }); });
  }).catch(function (e) { LLAVE_COLA_ = null; throw e; }));
}

/* ---------- Copia de los textos en el aparato ---------- */
var copiaVieja_ = null;
function preparaCopia() { return (copiaVieja_ = alm('get', 'copia', 'base').then(function (r) { MOTOR.rev = r ? r.rev : 0; return r; }).catch(function () { MOTOR.rev = 0; return null; })); }
function abreCopia() {   // con la llave ya puesta. Devuelve los datos, o null si no hay copia o no se puede abrir
  return (copiaVieja_ || Promise.resolve(null)).then(function (r) { copiaVieja_ = null; return r ? descifra(MOTOR.llave, r) : null; }).catch(function () { alm('delete', 'copia', 'base').catch(function () {}); return null; });
}
function guardaCopiaYa() {
  if (!MOTOR.llave || !MOTOR.rev) return Promise.resolve();
  var fotos = []; [D.fotos, D.audios].forEach(function (M) { Object.keys(M).forEach(function (k) { fotos.push.apply(fotos, M[k]); }); });
  var rev = MOTOR.rev;
  return cifra(MOTOR.llave, { entradas: D.todas, fotos: fotos, diarios: D.diarios, viajes: D.viajes, config: Object.keys(D.config).map(function (k) { return { clave: k, valor: D.config[k] }; }) })
    .then(function (r) { r.id = 'base'; r.rev = rev; return alm('put', 'copia', r); }).catch(function (e) { console.warn('Copia:', e); });
}
var guardaCopia = debounce(function () { (window.requestIdleCallback || setTimeout)(guardaCopiaYa); }, 2500);
/* Al cerrar sesión: fuera del aparato los textos y las fotos (lo que aún no se ha enviado se queda) */
function olvidaAparato() {
  MOTOR.llave = null; MOTOR.rev = 0; MOTOR.abierto = false; localStorage.removeItem('diario-pin');
  return Promise.all([alm('clear', 'copia').catch(function () {})].concat(window.caches ? ['diario-minis', 'diario-grandes'].map(function (c) { return caches.delete(c); }) : []));
}

/* ---------- Traer lo que ha cambiado ---------- */
function deRed(er) { return er && (er.status === 0 || /fetch|network|load failed|timeout|abort/i.test(er.message || '')); }
function llama(p) { return Promise.resolve(p).then(function (r) { if (r.error) { var e = new Error(r.error.message || 'error'); e.code = r.error.code; e.status = r.status; throw e; } return r.data; }); }
function pideCambios() { return llama(SBC.rpc('diario_sync', { p_desde: MOTOR.rev })); }
var COLS_E = COLS.concat(['id', 'num', 'origen', 'origen_id', 'creada', 'editada', 'borrada', 'compartida', 'tiempo', 'rev']);
/* La fila de la nube encima de la que hay en memoria (el mismo objeto, para que las listas pintadas sigan valiendo) */
function ponFila(f) {
  var e = D.porId[f.id];
  if (e && e.rev > f.rev) return e;   // una respuesta que llega tarde
  if (!e) e = D.porId[f.id] = {};
  COLS_E.forEach(function (k) { e[k] = f[k] === undefined ? null : f[k]; });
  e.etiquetas = e.etiquetas || []; e.personas = e.personas || [];
  if (COLA[f.id]) Object.assign(e, COLA[f.id].v);   // lo mío sin enviar, por delante
  return e;
}
function quitaFoto(id) {
  [D.fotos, D.audios].forEach(function (M) { Object.keys(M).forEach(function (k) { if (M[k].some(function (f) { return f.id === id; })) { M[k] = M[k].filter(function (f) { return f.id !== id; }); if (!M[k].length) delete M[k]; } }); });
}
function porOrden(a, b) { return (a.orden || 0) - (b.orden || 0) || (a.id < b.id ? -1 : 1); }
function cajonDe(f) { return /^audio/.test(f.mime || '') ? D.audios : D.fotos; }
function rehaz() {   // las listas que salen de D.porId
  D.todas = Object.keys(D.porId).map(function (k) { return D.porId[k]; });
  D.entradas = D.todas.filter(function (e) { return !e.borrada; }).sort(function (a, b) { return a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0; });
  D.diarios.sort(function (a, b) { return (a.orden || 0) - (b.orden || 0); });
  D.viajes.sort(function (a, b) { return String(b.desde || '').localeCompare(String(a.desde || '')); });
  if (D.diario && !D.diarios.some(function (x) { return x.id === D.diario; })) D.diario = '';
}
function vacia() { D.porId = {}; D.todas = []; D.entradas = []; D.fotos = {}; D.audios = {}; D.config = {}; D.diarios = []; D.viajes = []; }
/* d: lo que da diario_sync (o la copia del aparato). Devuelve si ha cambiado algo */
function aplica(d) {
  if (d.todo) vacia();
  (d.borradas || []).forEach(function (b) {
    if (b.t === 'diario_entradas') { if (!COLA[b.k]) { delete D.porId[b.k]; delete D.fotos[b.k]; delete D.audios[b.k]; } }
    else if (b.t === 'diario_fotos') quitaFoto(b.k);
    else if (b.t === 'diario_config') delete D.config[b.k];
    else if (b.t === 'diario_diarios') D.diarios = D.diarios.filter(function (x) { return x.id !== b.k; });
    else if (b.t === 'diario_viajes') { D.viajes = D.viajes.filter(function (x) { return x.id !== b.k; }); }
  });
  ['diarios', 'viajes'].forEach(function (t) {
    (d[t] || []).forEach(function (x) { var y = D[t].filter(function (z) { return z.id === x.id; })[0]; if (y) Object.assign(y, x); else D[t].push(x); });
  });
  (d.config || []).forEach(function (c) { D.config[c.clave] = c.valor; });
  if (d.copia && !Object.keys(COLA).length) d.entradas.forEach(function (e) { D.porId[e.id] = e; });   // la copia ya está como debe: más rápido
  else (d.entradas || []).forEach(ponFila);
  var fuera = {}, tocadas = {}, L = d.fotos || [];
  Object.keys(COLA).forEach(function (k) { (COLA[k].quita || []).forEach(function (f) { fuera[f.id] = 1; }); });
  if (L.length) {
    if (!d.todo) { var son = {}; L.forEach(function (f) { son[f.id] = 1; }); [D.fotos, D.audios].forEach(function (M) { Object.keys(M).forEach(function (k) { if (M[k].some(function (f) { return son[f.id]; })) M[k] = M[k].filter(function (f) { return !son[f.id]; }); }); }); }
    L.forEach(function (f) { if (fuera[f.id]) return; var M = cajonDe(f); (M[f.entrada_id] = M[f.entrada_id] || []).push(f); tocadas[f.entrada_id] = 1; });
    Object.keys(tocadas).forEach(function (k) { [D.fotos, D.audios].forEach(function (M) { if (M[k]) M[k].sort(porOrden); }); });
    [D.fotos, D.audios].forEach(function (M) { Object.keys(M).forEach(function (k) { if (!M[k].length) delete M[k]; }); });
  }
  if (d.rev) MOTOR.rev = d.rev;
  var hay = !!((d.entradas || []).length || L.length || (d.borradas || []).length || (d.diarios || []).length || (d.viajes || []).length || (d.config || []).length);
  if (hay || d.todo) rehaz();
  return hay;
}
/* La cola, encima de los datos recién abiertos */
function ponCola() {
  Object.keys(COLA).forEach(function (id) {
    var it = COLA[id], e = D.porId[id];
    if (!e) e = D.porId[id] = Object.assign({ id: id, titulo: '', texto: '', etiquetas: [], personas: [], editada: new Date(it.hora).toISOString() });
    Object.assign(e, it.v);
    (it.quita || []).forEach(function (f) { quitaFoto(f.id); });
    (it.fotos || []).forEach(function (f) { ponFoto(f.fila); if (f.mini && !MINI_LOCAL[f.fila.id]) MINI_LOCAL[f.fila.id] = URL.createObjectURL(f.mini); });
  });
  rehaz();
}
function ponFoto(fila) { quitaFoto(fila.id); var M = cajonDe(fila); (M[fila.entrada_id] = M[fila.entrada_id] || []).push(fila); M[fila.entrada_id].sort(porOrden); }

/* Mira si hay algo nuevo en la nube (al volver a la app, cada minuto y antes de editar) */
function trae() {
  if (MOTOR.trayendo) return MOTOR.trayendo;
  if (!MOTOR.abierto || MOTOR.sinRed || IMPORTANDO) return Promise.resolve(false);
  var p = (MOTOR.enviando || Promise.resolve()).then(pideCambios).then(function (d) {
    MOTOR.traidoEn = Date.now(); if (MOTOR.error === 'red' && !Object.keys(COLA).length) { MOTOR.error = ''; pintaRed(); }
    if (!d || !d.yo) return false;
    var antes = MOTOR.rev, hay = aplica(d);
    if (d.todo) ponCola();
    if (hay || antes !== MOTOR.rev) guardaCopia();
    if (hay) { pintaSelDiario(); repinta(); }
    return hay;
  }).catch(function (er) { if (deRed(er)) { MOTOR.error = MOTOR.error || 'red'; pintaRed(); } else console.warn('Traer:', er); return false; }).then(function (r) { MOTOR.trayendo = null; return r; });
  return (MOTOR.trayendo = p);
}
/* Vuelve a pintar lo que se ve, sin molestar: ni con una ficha abierta ni mientras se escribe en la pantalla */
function repinta() {
  var act = document.activeElement, escribiendo = act && $('vista').contains(act) && /^(INPUT|TEXTAREA|SELECT)$/.test(act.tagName);
  if (E || $('capa').style.display !== 'none' || escribiendo || D.vista === 'ajustes' || D.vista === 'mapa' || IMPORTANDO) { MOTOR.sucio = true; return; }
  MOTOR.sucio = false; ir(D.vista, true);
}

/* ---------- Guardar: a la cola del aparato ---------- */
function igual(k, a, b) {
  if (a === undefined || a === '') a = null; if (b === undefined || b === '') b = null;
  if (k === 'fecha' || k === 'borrada' || k === 'editada') return a === b || (!!a && !!b && new Date(a).getTime() === new Date(b).getTime());
  if (k === 'favorita') return !!a === !!b;
  if (k === 'etiquetas' || k === 'personas') { a = a || []; b = b || []; }
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
/* Cambia una entrada: se ve al momento y queda apuntado para enviarlo. o: { nueva, antes, fotos: [{fila, mini}], quita: [fila], orden: [{id, orden}] }
   La promesa se cumple cuando está a salvo en el aparato (no espera a la red). */
function cambia(id, v, o) {
  o = o || {};
  var e = D.porId[id], it = COLA[id], nuevo = !it;
  if (nuevo) it = { id: id, nueva: !!o.nueva, v: {}, antes: {}, fotos: [], quita: [], orden: [], n: 0, hora: Date.now(), mandado: {} };   // mandado: lo que se ha ido enviando de cada dato, por si se pierde la respuesta
  else it = Object.assign({}, it, { v: Object.assign({}, it.v), antes: Object.assign({}, it.antes), fotos: it.fotos.slice(), quita: it.quita.slice(), orden: it.orden.slice() });
  Object.keys(v).forEach(function (k) { if (!(k in it.antes)) it.antes[k] = o.antes && k in o.antes ? o.antes[k] : e && e[k] !== undefined ? e[k] : null; it.v[k] = v[k]; });
  (o.quita || []).forEach(function (f) { var i = it.fotos.findIndex(function (x) { return x.fila.id === f.id; }); if (i >= 0) it.fotos.splice(i, 1); it.quita.push({ id: f.id, mini: f.mini || null, drive_id: f.drive_id || null }); });
  it.fotos = it.fotos.concat(o.fotos || []);
  (o.orden || []).forEach(function (x) { var f = it.fotos.filter(function (y) { return y.fila.id === x.id; })[0]; if (f) f.fila.orden = x.orden; else it.orden = it.orden.filter(function (y) { return y.id !== x.id; }).concat(x); });
  it.n++; it.guardada = false;
  var previo = COLA[id]; COLA[id] = it;   // ya mismo: si se está enviando el anterior, tiene que ver que hay algo nuevo
  return apuntaCola(it).catch(function (er) { if (COLA[id] === it) { if (previo) COLA[id] = previo; else delete COLA[id]; } throw er; }).then(function () {
    if (!e) e = D.porId[id] = { id: id };
    Object.assign(e, v);
    (o.quita || []).forEach(function (f) { quitaFoto(f.id); });
    (o.fotos || []).forEach(function (f) { ponFoto(f.fila); });
    (o.orden || []).forEach(function (x) { [D.fotos[id], D.audios[id]].forEach(function (L) { (L || []).forEach(function (f) { if (f.id === x.id) f.orden = x.orden; }); if (L) L.sort(porOrden); }); });
    rehaz(); envia();
    return e;
  });
}
function apuntaCola(it) {
  return llaveCola().then(function (k) { return cifra(k, { v: it.v, antes: it.antes }); }).then(function (r) {
    return alm('put', 'cola', { id: it.id, nueva: it.nueva, n: it.n, hora: it.hora, fotos: it.fotos, quita: it.quita, orden: it.orden, iv: r.iv, c: r.c });
  }).then(function () { it.guardada = true; });
}
function leeCola() {
  return alm('getAll', 'cola').then(function (L) {
    if (!L.length) return;
    return llaveCola().then(function (k) {
      return Promise.all(L.map(function (r) { return descifra(k, r).then(function (x) { if (!COLA[r.id]) COLA[r.id] = { id: r.id, nueva: r.nueva, n: r.n, hora: r.hora, fotos: r.fotos || [], quita: r.quita || [], orden: r.orden || [], guardada: true, mandado: {}, v: x.v, antes: x.antes }; }); }));
    });
  }).catch(function (e) { console.warn('Cola:', e); });
}

/* ---------- Enviar la cola ---------- */
function envia() {
  clearTimeout(MOTOR.reloj); pintaRed();
  if (MOTOR.enviando) return MOTOR.enviando;
  if (MOTOR.sinRed || !MOTOR.abierto || !Object.keys(COLA).length) return Promise.resolve();
  if (!navigator.onLine) { MOTOR.error = 'red'; pintaRed(); return Promise.resolve(); }
  var trabajo = function () {
    var L = Object.keys(COLA).map(function (k) { return COLA[k]; }).sort(function (a, b) { return a.hora - b.hora; }), fallo = null;
    return L.reduce(function (p, it) {
      return p.then(function () { if (fallo && deRed(fallo)) return; return enviaUna(it.id).catch(function (er) { fallo = er; }); });
    }, Promise.resolve()).then(function () { if (fallo) throw fallo; });
  };
  // de una en una y desde una sola pestaña
  var p = (MOTOR.trayendo || Promise.resolve()).then(function () { return navigator.locks ? navigator.locks.request('diario-cola', trabajo) : trabajo(); }).then(function () { MOTOR.error = ''; MOTOR.espera = 0; }, function (er) {
    MOTOR.error = deRed(er) ? 'red' : (er.message || String(er));
    MOTOR.espera = Math.min(60000, (MOTOR.espera || 1250) * 2); MOTOR.reloj = setTimeout(envia, MOTOR.espera);
  }).then(function () {
    MOTOR.enviando = null; pintaRed(); guardaCopia(); subirPendientes();
    if (!MOTOR.error && Object.keys(COLA).length) envia();   // ha entrado algo mientras tanto
  });
  return (MOTOR.enviando = p);
}
function enviaUna(id) {
  var it = COLA[id]; if (!it) return Promise.resolve();
  return alm('get', 'cola', id).then(function (r) { return !!r; }, function () { return true; }).then(function (sigue) {
    if (!sigue && COLA[id] && COLA[id].guardada) { delete COLA[id]; return; }   // ya lo ha enviado otra pestaña
    it = COLA[id]; if (!it) return; var n = it.n, F = it.fotos.slice(), Q = it.quita.slice(), O = it.orden.slice();
    return enviaTexto(it, 0).then(function (fila) { return enviaFotos(it, F, Q, O).then(function () { return fila; }); }).then(function (fila) {
      var ya = COLA[id]; if (!ya) return;
      if (ya.n === n) { delete COLA[id]; ponFila(fila); rehaz(); return alm('delete', 'cola', id); }
      // la has vuelto a cambiar mientras se enviaba: queda solo lo nuevo
      var antes = {}, v = {}; Object.keys(ya.v).forEach(function (k) { if (!igual(k, ya.v[k], it.v[k]) || !(k in it.v)) { v[k] = ya.v[k]; antes[k] = k in it.v ? it.v[k] : ya.antes[k]; } });
      COLA[id] = { id: id, nueva: false, mandado: ya.mandado, v: v, antes: antes, n: ya.n, hora: ya.hora, fotos: ya.fotos.filter(function (f) { return F.indexOf(f) < 0; }), quita: ya.quita.filter(function (f) { return Q.indexOf(f) < 0; }), orden: ya.orden.filter(function (f) { return O.indexOf(f) < 0; }) };
      ponFila(fila); rehaz(); return apuntaCola(COLA[id]);
    });
  });
}
function enviaTexto(it, vuelta) {
  if (vuelta > 5) return Promise.reject(new Error('La entrada no deja de cambiar'));
  var T = function () { return SBC.from('diario_entradas'); }, otra = function () { return enviaTexto(it, vuelta + 1); };
  var arregla = function (er) {   // el diario o el viaje ya no existen
    if (er.code !== '23503') throw er;
    if (it.v.viaje_id && !viajeDe(it.v.viaje_id)) it.v.viaje_id = null; else if (it.v.diario_id && !diarioDe(it.v.diario_id)) it.v.diario_id = null; else if (it.v.viaje_id) it.v.viaje_id = null; else throw er;
    return otra();
  };
  function crea(v) {
    v = Object.assign({ id: it.id, editada: new Date(it.hora).toISOString() }, v); if (!v.diario_id) v.diario_id = (D.diarios[0] || {}).id || null;
    apuntaMandado(it, v);
    return llama(T().insert(v).select()).then(function (r) { return r[0]; }, function (er) { if (er.code === '23505') { it.nueva = false; return otra(); } return arregla(er); });
  }
  if (it.nueva) return crea(it.v);
  return llama(T().select('*').eq('id', it.id)).then(function (r) {
    var nube = r[0];
    if (!nube) {   // otro aparato la ha borrado del todo: lo escrito no se pierde
      var e = D.porId[it.id] || {}, v = { creada: e.creada || undefined }; COLS.forEach(function (k) { if (e[k] !== undefined) v[k] = e[k]; });
      return crea(Object.assign(v, it.v));
    }
    var v2 = junta_(it, nube); if (!Object.keys(v2).length) return nube;
    if (Object.keys(v2).some(function (k) { return COLS.indexOf(k) >= 0 && k !== 'favorita'; })) v2.editada = new Date().toISOString();
    apuntaMandado(it, v2);
    return llama(T().update(v2).eq('id', it.id).eq('rev', nube.rev).select()).then(function (x) { return x.length ? x[0] : otra(); }, arregla);
  });
}
function apuntaMandado(it, v) { Object.keys(v).forEach(function (k) { if (k in it.v) (it.mandado[k] = (it.mandado[k] || []).slice(-9)).push({ v: v[k], de: it.v[k] }); }); }
/* Qué hay que escribir en la nube para que quede lo mío sin perder lo de otro */
function junta_(it, nube) {
  var out = {}, extra = [];
  Object.keys(it.v).forEach(function (k) {
    var mio = it.v[k], antes = it.antes[k], suyo = nube[k];
    if (igual(k, suyo, mio)) return;
    var m = (it.mandado[k] || []).filter(function (x) { return igual(k, suyo, x.v); }).pop();
    if (m) { if (igual(k, mio, m.de)) return; antes = m.de; }   // esto ya llegó (quizá sin respuesta): lo que hay en la nube es mío
    if (igual(k, suyo, antes)) { out[k] = mio; return; }
    if (k === 'texto') { out[k] = juntaTexto(antes || '', mio || '', suyo || ''); if (igual(k, out[k], suyo)) delete out[k]; }
    else if (k === 'etiquetas' || k === 'personas') {
      antes = antes || []; mio = mio || [];
      out[k] = (suyo || []).filter(function (x) { return antes.indexOf(x) < 0 || mio.indexOf(x) >= 0; }); mio.forEach(function (x) { if (out[k].indexOf(x) < 0 && antes.indexOf(x) < 0) out[k].push(x); });
      if (igual(k, out[k], suyo)) delete out[k];
    } else { if (k === 'titulo' && suyo && mio) extra.push(suyo); out[k] = mio; }
  });
  if (extra.length) out.texto = ('texto' in out ? out.texto : nube.texto || '') + '<p><em>(título en el otro aparato: ' + esc(extra[0]) + ')</em></p>';
  if (nube.borrada && !('borrada' in it.v) && Object.keys(out).some(function (k) { return k === 'texto' || k === 'titulo'; })) out.borrada = null;   // la tiraste en otro aparato, pero aquí has seguido escribiendo
  return out;
}
function juntaTexto(antes, mio, suyo) {
  if (!mio.trim() || suyo.indexOf(mio) >= 0) return suyo;
  if (!suyo.trim() || mio.indexOf(suyo) >= 0) return mio;
  if (suyo.indexOf(antes) === 0) return mio + suyo.slice(antes.length);   // el otro ha añadido al final (como hace Claude)
  if (mio.indexOf(antes) === 0) return suyo + mio.slice(antes.length);
  return mio + '<hr><p><em>(escrito a la vez en otro aparato)</em></p>' + suyo;
}
function enviaFotos(it, F, Q, O) {
  var p = Promise.resolve();
  if (Q.length) p = llama(SBC.from('diario_fotos').delete().in('id', Q.map(function (f) { return f.id; }))).then(function () {
    var rutas = Q.map(function (f) { return f.mini; }).filter(Boolean), ds = Q.filter(function (f) { return f.drive_id; }).map(function (f) { return { accion: 'papelera', file_id: f.drive_id }; });
    if (rutas.length) SBC.storage.from(BUCKET).remove(rutas).catch(function () {});
    if (ds.length) ayudante(ds).catch(function () {});
    return Promise.all(Q.map(function (f) { return pendientes('delete', f.id); }));
  });
  if (F.length) p = p.then(function () {   // las miniaturas, de cuatro en cuatro; y las filas, todas de una vez
    var i = 0, minis = F.filter(function (f) { return f.mini && !f.subida; });
    function uno() {
      if (i >= minis.length) return Promise.resolve();
      var f = minis[i++];
      return SBC.storage.from(BUCKET).upload(f.fila.mini, f.mini, { contentType: 'image/jpeg', upsert: true }).then(function (u) { if (u.error) { var e = new Error('Miniatura: ' + u.error.message); e.status = u.error.status || (deRed(u.error) ? 0 : 1); throw e; } f.subida = true; guardaMini(f.fila.mini, f.mini); return uno(); });
    }
    return Promise.all([uno(), uno(), uno(), uno()]);
  }).then(function () { return llama(SBC.from('diario_fotos').upsert(F.map(function (f) { return f.fila; }))); });
  if (O.length) p = p.then(function () { return Promise.all(O.map(function (x) { return llama(SBC.from('diario_fotos').update({ orden: x.orden }).eq('id', x.id)); })); });
  return p;
}
function enCola(fotoId) { return Object.keys(COLA).some(function (k) { return COLA[k].fotos.some(function (f) { return f.fila.id === fotoId; }); }); }

/* ---------- Aviso de arriba ---------- */
function pintaRed() {
  var el = $('redE'); if (!el) return;
  var n = Object.keys(COLA).length, malo = MOTOR.error && MOTOR.error !== 'red', txt = '';
  if (malo && n) txt = '⚠️ ' + n + ' sin enviar'; else if (!navigator.onLine || MOTOR.error === 'red') txt = '📴 Sin conexión' + (n ? ' · ' + n + (n === 1 ? ' entrada guardada aquí' : ' entradas guardadas aquí') : '');
  el.textContent = txt;
  el.onclick = function () { if (malo) toast('⚠️ No se ha podido enviar: ' + MOTOR.error + '. Se vuelve a intentar solo.', 6000); else toast('Lo que escribas se guarda en este aparato y se envía solo al volver la conexión.', 4500); envia(); };
}
window.addEventListener('online', function () { MOTOR.espera = 0; if (MOTOR.sinRed) { if (!E) arranca(); return; } pintaRed(); envia(); trae(); });
window.addEventListener('offline', function () { MOTOR.error = 'red'; pintaRed(); });
setInterval(function () { if (!document.hidden && MOTOR.abierto && navigator.onLine && Date.now() - MOTOR.traidoEn > 55000) trae(); }, 20000);
