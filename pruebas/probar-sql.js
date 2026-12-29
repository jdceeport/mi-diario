/* La base: permisos, números de cambio, borrados, contraseña y llave.   node pruebas/probar-sql.js */
'use strict';
const { base } = require('./base.js'), { marcador } = require('./comun.js');
(async () => {
  const { ok, fin } = marcador('Base de datos'), B = await base({ entradas: 60, fotos: 80, pin: 'inventada1' });
  const sync = (q, d) => B.como(q, async t => (await t.query('select diario_sync($1) j', [d])).rows[0].j), abrir = (q, p) => B.como(q, async t => (await t.query('select diario_abrir($1) j', [p])).rows[0].j);
  const falla = async (q, s) => { try { const r = await B.como(q, t => t.query(s)); return r.rows.length === 0 ? 'vacío' : false; } catch (e) { return e.message; } };
  let a = await sync('yo', 0); ok(a.yo && a.todo && a.entradas.length === 60 && a.fotos.length === 80 && a.diarios.length > 0, 'trae todo la primera vez');
  ok((await sync('otro', 0)).yo === false && Object.keys(await sync('otro', 0)).length === 1, 'otra cuenta no recibe nada');
  for (const q of ['nadie', 'copia']) for (const f of ['diario_sync(0)', 'diario_abrir(null)']) ok(/permission denied/.test(await falla(q, 'select ' + f)), q + ' no puede llamar a ' + f);
  for (const t of ['diario_entradas', 'diario_fotos', 'diario_config', 'diario_viajes', 'diario_diarios']) { ok(await falla('otro', 'select * from ' + t), 'otra cuenta no lee ' + t); ok(/denied/.test(await falla('nadie', 'select * from ' + t)), 'sin entrar no se lee ' + t); }
  for (const t of ['diario_borradas', 'seguridad']) for (const q of ['yo', 'otro', 'nadie', 'copia']) ok(await falla(q, 'select * from ' + t), q + ' no lee ' + t);
  ok(/denied/.test(await falla('yo', "select nextval('diario_rev')")), 'nadie mueve el contador a mano');
  let b = await sync('yo', a.rev); ok(!b.todo && !b.entradas.length && !b.fotos.length && !b.borradas.length && b.rev === a.rev, 'sin cambios no trae nada');
  const [e1, e2] = a.entradas; await B.como('yo', t => t.query('update diario_entradas set titulo = $1 where id = $2', ['Cambiada', e1.id])); b = await sync('yo', a.rev);
  ok(b.entradas.length === 1 && b.entradas[0].titulo === 'Cambiada' && b.rev > a.rev, 'trae solo la cambiada');
  const nf = a.fotos.filter(f => f.entrada_id === e2.id).length; await B.como('yo', t => t.query('delete from diario_entradas where id = $1', [e2.id])); let c = await sync('yo', b.rev);
  ok(c.borradas.some(x => x.t === 'diario_entradas' && x.k === e2.id) && c.borradas.filter(x => x.t === 'diario_fotos').length === nf && !c.entradas.length, 'avisa de lo borrado (y sus fotos)', c.borradas);
  await B.como('yo', t => t.query("insert into diario_config (clave, valor) values ('prueba', '1') on conflict (clave) do update set valor = '2'")); c = await sync('yo', c.rev); ok(c.config.length === 1, 'los ajustes también');
  ok((await sync('yo', 9e9)).todo, 'si el número es mayor que el de la nube, empieza de cero');
  /* contraseña y llave */
  let k = await abrir('yo', null); ok(k.r === 'pide' && !k.llave, 'sin contraseña no da la llave', k);
  k = await abrir('yo', 'mala'); ok(/^mal/.test(k.r) && !k.llave, 'con una mala tampoco', k);
  k = await abrir('yo', 'inventada1'); ok(k.r === 'ok' && k.llave && Buffer.from(k.llave, 'base64').length === 32, 'con la buena, sí');
  ok((await abrir('yo', 'inventada1')).llave === k.llave, 'siempre la misma llave');
  ok(await falla('otro', "select diario_abrir('inventada1')"), 'otra cuenta no, ni con la contraseña');
  for (let i = 0; i < 5; i++) k = await abrir('yo', 'mala' + i); ok(k.r === 'bloqueado' && !k.llave, 'cinco fallos: bloqueado', k);
  k = await abrir('yo', 'inventada1'); ok(k.r === 'bloqueado' && !k.llave, 'bloqueado, ni con la buena', k); ok((await abrir('yo', null)).r === 'bloqueado', 'y lo dice al abrir');
  k = await abrir('reciente', null); ok(k.r === 'ok' && k.llave, 'entrar de nuevo con Google lo desbloquea'); ok((await abrir('yo', null)).r === 'pide', 'y después vuelve a pedirla');
  await B.db.close(); process.exit(fin());
})().catch(e => { console.error(e); process.exit(1); });
