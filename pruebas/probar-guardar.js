/* Guardar, juntar cambios de dos aparatos y trabajar sin conexión.   node pruebas/probar-guardar.js */
'use strict';
const { abre, quieto, corre, espera } = require('./comun.js');
corre('Guardar y sincronizar', 8161, async ({ S, N, ok }) => {
  const A = await N.pagina(await N.contexto()), B = await N.pagina(await N.contexto()); await Promise.all([abre(A, S), abre(B, S)]);
  const fila = async id => (await S.sql(`select * from diario_entradas where id='${id}'`))[0];
  const escribe = (P, id, h, t) => P.js(`(editar('${id}'),$('eX').innerHTML=${JSON.stringify(h)},${t ? `$('eT').value=${JSON.stringify(t)},` : ''}cambiado(),guardar(true),1)`);
  const cerrada = P => P.hasta("$('capa').style.display==='none'&&!E", 8000, 'ficha cerrada');
  const ids = await A.js("D.entradas.slice(5,30).map(e=>e.id)"), base = async (i, h) => { await S.sql(`update diario_entradas set texto='${h}', titulo='T' where id='${ids[i]}'`); await A.js('trae()'); await B.js('trae()'); };
  /* entrada nueva */
  await A.js("(nueva(),$('eT').value='Nueva A',$('eX').innerHTML='<div>uno</div>',cambiado(),window.__id=E.e.id,guardar(true),1)"); await cerrada(A); await quieto(A); const idA = await A.js('window.__id');
  ok((await fila(idA)).titulo === 'Nueva A', 'la entrada nueva llega a la nube'); await B.js('trae()'); ok(await B.js(`D.porId['${idA}'].titulo`) === 'Nueva A', 'y al otro aparato'); ok(await B.js(`!!document.querySelector('.ent[data-id="${idA}"]')`), 'y se ve en su lista');
  /* dos aparatos, datos distintos de la misma entrada */
  await base(0, '<div>hola</div>'); await B.js(`(editar('${ids[0]}'),1)`); await escribe(A, ids[0], '<div>hola</div>', 'Título de A'); await quieto(A);
  await B.js("($('eL').value='Sitio de B',cambiado(),guardar(true),1)"); await cerrada(B); await quieto(B); let f = await fila(ids[0]); ok(f.titulo === 'Título de A' && f.lugar === 'Sitio de B', 'cada uno cambia un dato: se quedan los dos', f);
  /* dos aparatos, el mismo texto */
  await base(1, '<div>base</div>'); await B.js(`(editar('${ids[1]}'),1)`); await B.hasta('!MOTOR.trayendo'); await escribe(A, ids[1], '<div>base cambiada por A</div>'); await quieto(A);
  await B.js("($('eX').innerHTML='<div>base cambiada por B</div>',cambiado(),guardar(true),1)"); await cerrada(B); await quieto(B); f = await fila(ids[1]); ok(/por A/.test(f.texto) && /por B/.test(f.texto), 'los dos cambian el texto: no se pierde ninguno', f.texto);
  /* Claude añade al final mientras se escribe */
  await base(2, '<div>base</div>'); await B.js(`(editar('${ids[2]}'),1)`); await B.hasta('!MOTOR.trayendo'); await S.sql(`update diario_entradas set texto=texto||'<div>de Claude</div>' where id='${ids[2]}'`);
  await B.js("($('eX').innerHTML='<div>base y más mío</div>',cambiado(),guardar(true),1)"); await cerrada(B); await quieto(B); f = await fila(ids[2]); ok(f.texto === '<div>base y más mío</div><div>de Claude</div>', 'lo que añade Claude al final se junta limpio', f.texto);
  /* etiquetas en los dos */
  await S.sql(`update diario_entradas set etiquetas='{a,b}' where id='${ids[3]}'`); await A.js('trae()'); await S.sql(`update diario_entradas set etiquetas='{a,b,c}' where id='${ids[3]}'`); await A.js(`cambia('${ids[3]}',{etiquetas:['b','d']},{antes:{etiquetas:['a','b']}})`); await quieto(A); f = await fila(ids[3]); ok(f.etiquetas.slice().sort().join() === 'b,c,d', 'etiquetas: se juntan los añadidos y los quitados', f.etiquetas);
  /* uno la tira, otro escribe */
  await base(4, '<div>x</div>'); await A.js(`cambia('${ids[4]}',{borrada:new Date().toISOString()})`); await quieto(A); await B.js(`cambia('${ids[4]}',{texto:'<div>x y sigo</div>'})`); await quieto(B); f = await fila(ids[4]); ok(!f.borrada && /sigo/.test(f.texto), 'si uno la tira y otro sigue escribiendo, no se pierde');
  /* uno la borra del todo, otro escribe */
  await base(5, '<div>y</div>'); await S.sql(`delete from diario_entradas where id='${ids[5]}'`); await B.js(`cambia('${ids[5]}',{texto:'<div>y sigo yo</div>'})`); await quieto(B); f = await fila(ids[5]); ok(f && /sigo yo/.test(f.texto) && f.titulo === 'T', 'borrada del todo mientras se escribía: vuelve con lo escrito', f);
  /* se pierde la respuesta: no se repite */
  await S.get('_falla?que=' + encodeURIComponent('POST /rest/v1/diario_entradas') + '&n=1&tras=1'); await A.js("(nueva(),$('eT').value='Una vez',$('eX').innerHTML='<div>z</div>',cambiado(),guardar(true),1)"); await cerrada(A); await quieto(A); ok((await S.sql("select 1 from diario_entradas where titulo='Una vez'")).length === 1, 'si se pierde la respuesta al crear, no se duplica');
  await base(6, '<div>m</div>'); await S.get('_falla?que=' + encodeURIComponent('PATCH /rest/v1/diario_entradas') + '&n=2&tras=1'); await A.js(`cambia('${ids[6]}',{texto:'<div>m2</div>'})`); await quieto(A); f = await fila(ids[6]); ok(f.texto === '<div>m2</div>', 'ni al cambiar', f.texto);
  /* cambiar otra vez mientras se envía */
  await base(7, '<div>0</div>'); await S.get('_red?ms=250'); await A.js(`(cambia('${ids[7]}',{texto:'<div>1</div>'}),setTimeout(()=>cambia('${ids[7]}',{texto:'<div>2</div>',titulo:'T2'}),330),1)`); await espera(600); await quieto(A); f = await fila(ids[7]); ok(f.texto === '<div>2</div>' && f.titulo === 'T2', 'cambiarla mientras se envía: llega lo último, sin repetir texto', f.texto); await S.get('_red?ms=5');
  for (const [nom, mas] of [['', ''], [' y Claude añade al final', '<div>de Claude</div>']]) {   // se pierde la respuesta y, antes de reintentar, se cambia otra vez
    await base(10, '<div>0</div>'); await S.get('_falla?que=&n=0'); if (mas) await S.sql(`update diario_entradas set texto=texto||'${mas}' where id='${ids[10]}'`);
    await A.js(`(async()=>{const T=enviaTexto;let una=true;enviaTexto=(i,v)=>T(i,v).then(async f=>{if(una){una=false;enviaTexto=T;await cambia('${ids[10]}',{texto:'<div>2</div>'});const e=new Error('Failed to fetch');e.status=0;throw e}return f});await cambia('${ids[10]}',{texto:'<div>1</div>'},{antes:{texto:'<div>0</div>'}});return 1})()`); await espera(150); await quieto(A);
    f = await fila(ids[10]); ok(f.texto === '<div>2</div>' + mas, 'respuesta perdida y otro cambio' + nom, f.texto);
    await base(11, '<div>0</div>'); if (mas) await S.sql(`update diario_entradas set texto=texto||'${mas}' where id='${ids[11]}'`);
    await A.js(`(async()=>{const T=enviaTexto;let una=true;enviaTexto=(i,v)=>T(i,v).then(async f=>{if(una){una=false;enviaTexto=T;await cambia('${ids[11]}',{texto:'<div>2</div>'})}return f});await cambia('${ids[11]}',{texto:'<div>1</div>'},{antes:{texto:'<div>0</div>'}});return 1})()`); await espera(150); await quieto(A);
    f = await fila(ids[11]); ok(f.texto === '<div>2</div>' + mas, 'cambiar otra vez con el envío a medias' + nom, f.texto);
  }
  const idN = await A.js(`(async()=>{const T=enviaTexto,id=uuid();let una=true;enviaTexto=(i,v)=>T(i,v).then(async f=>{if(una){una=false;enviaTexto=T;await cambia(id,{texto:'<div>n2</div>'});const e=new Error('Failed to fetch');e.status=0;throw e}return f});await cambia(id,{fecha:new Date().toISOString(),titulo:'N',texto:'<div>n1</div>'},{nueva:true});return id})()`); await espera(150); await quieto(A); f = await fila(idN); ok(f.texto === '<div>n2</div>', 'lo mismo con una entrada nueva', f.texto);
  const rap = await A.js(`(async()=>{for(let i=0;i<25;i++){await cambia('${ids[8]}',{titulo:'r'+i});if(i%4===0)await new Promise(r=>setTimeout(r,8))}return 1})()`); await quieto(A); ok(rap && (await fila(ids[8])).titulo === 'r24', '25 cambios seguidos: queda el último');
  /* sin conexión con el diario abierto */
  await S.get('_corte?si=1'); const nAntes = (await S.sql('select count(*) n from diario_entradas'))[0].n;
  await A.js("(nueva(),$('eT').value='Sin red',$('eX').innerHTML='<div>escrita sin red</div>',cambiado(),guardar(true),1)"); await cerrada(A); ok(await A.js("D.entradas.some(e=>e.titulo==='Sin red')"), 'sin conexión se guarda y se ve'); await A.hasta("/Sin conexión · 1/.test($('redE').textContent)", 5000, 'aviso de sin conexión');
  await A.js(`cambia('${ids[9]}',{titulo:'Tocada sin red'})`); await A.js("(nueva(),$('eT').value='Medio escrita',$('eX').innerHTML='<div>a medias</div>',cambiado(),escribeBorrador(),1)");
  /* se cierra la app y se abre sin conexión */
  await A.ir(S.u); await A.hasta("/Sin conexión/.test($('entrada').textContent)&&$('entrada').style.display!=='none'", 20000, 'pantalla sin conexión'); ok(await A.js("$('candado').style.display==='none'&&!/Sin acceso|Google/.test($('entrada').textContent)&&!!$('srE')"), 'al abrir sin conexión no echa ni pide entrar: deja escribir', await A.js("$('entrada').textContent"));
  ok(!(await A.js("Object.keys(D.porId).length")), 'y no enseña el diario'); await A.hasta("/2 entradas guardadas/.test($('entrada').textContent)", 4000, 'cuenta lo que espera');
  await A.js("($('srE').click(),$('eT').value='Con la app recién abierta',$('eX').innerHTML='<div>otra</div>',cambiado(),guardar(true),1)"); await A.hasta("$('srE')&&/3 entradas/.test($('entrada').textContent)", 6000, 'vuelve a la pantalla sin conexión');
  await S.get('_corte?si=0'); ok((await S.sql('select count(*) n from diario_entradas'))[0].n === nAntes, 'hasta aquí no ha llegado nada'); await A.js("($('srR').click(),1)"); await A.hasta("$('iPin')", 8000); ok(await A.js('Object.keys(D.porId).length') <= 1, 'con conexión pide la contraseña antes de enseñar nada');
  await A.js("($('iPin').value='inventada1',$('pinOk').click(),1)"); await A.hasta('MOTOR.abierto'); await quieto(A);
  const L = (await S.sql("select titulo from diario_entradas where titulo in ('Sin red','Con la app recién abierta','Tocada sin red','Medio escrita')")).map(x => x.titulo).sort(); ok(L.join() === 'Con la app recién abierta,Sin red,Tocada sin red', 'al volver llega todo, una sola vez', L);
  ok(await A.js("/Medio escrita/.test((document.querySelector('.borr')||{}).textContent||'')"), 'y ofrece recuperar la que estaba a medias');
  ok(await A.js("(D.entradas.find(e=>e.titulo==='Con la app recién abierta')||{}).diario_id===D.diarios[0].id"), 'la escrita sin red queda en un diario');
  /* el token ha caducado y no hay red */
  await A.ir(S.u + '?x'); await A.hasta("$('iPin')"); await A.js("(()=>{const a=JSON.parse(localStorage['diario-auth']);a.expires_at=1000;localStorage['diario-auth']=JSON.stringify(a);return 1})()"); await S.get('_corte?si=1'); await A.ir(S.u); await A.hasta("$('srE')&&$('entrada').style.display!=='none'", 20000, 'sin conexión con la sesión caducada'); ok(!(await A.js("/Google/.test($('entrada').textContent)")), 'sesión caducada sin red: no pide Google'); await S.get('_corte?si=0');
  /* copia del aparato: cifrada */
  await B.js('guardaCopiaYa()'); const C = await B.js("alm('get','copia','base').then(r=>({k:Object.keys(r).sort().join(),t:new TextDecoder().decode(r.c).includes('Inventada')}))"); ok(C.k === 'c,id,iv,rev' && !C.t, 'la copia del aparato no tiene texto a la vista', C);
  ok(await B.js("alm('getAll','llaves').then(l=>l.every(x=>!x.k.extractable&&x.id==='cola'))"), 'la llave de la copia no se guarda en el aparato');
  await S.get('_n?cero=1'); await abre(B, S); await espera(300); const pet = (await S.get('_n')).filter(x => !/object\/sign/.test(x.p)), kb = pet.reduce((n, x) => n + (x.b || 0), 0); ok(pet.filter(x => /diario_sync/.test(x.p)).length <= 2 && kb < 8000 && await B.js('D.entradas.length') > 390, 'la segunda vez solo baja lo cambiado', pet);
  const igual = await B.js("D.todas.map(e=>e.id+e.titulo+e.texto).sort().join('|').length"), nube = (await S.sql("select string_agg(id||titulo||texto,'|' order by id) t from diario_entradas"))[0].t.length; ok(igual === nube, 'y queda igual que la nube', [igual, nube]);
  ok(!A.errores.length && !B.errores.length, 'sin errores de programa', A.errores.concat(B.errores));
});
