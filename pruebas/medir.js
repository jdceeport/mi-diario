/* Mide tiempos y descargas con la nube local (datos inventados, mismo tamaño que el diario de verdad).
     node pruebas/medir.js [carpeta de la web] [movil]            SIN_SYNC=1 para la versión de antes de la sincronización */
'use strict';
const { navegador, servidor, espera } = require('./navegador.js');
const WEB = process.argv[2], MOVIL = process.argv[3] === 'movil', PIN = 'inventada1';
(async () => {
  const S = await servidor(8151, MOVIL ? 150 : 110, WEB, PIN), N = await navegador(), P = await N.pagina(), R = {};
  if (MOVIL) { await P.movil(); await P.cpu(4); } await P.red(MOVIL ? 60 : 20, MOVIL ? 10 : 50);
  const pet = async () => { const L = await S.get('_n?cero=1'); return L.length + ' peticiones, ' + Math.round(L.reduce((n, x) => n + (x.b || 0), 0) / 1024) + ' KB'; };
  const mide = async e => Math.round(await P.js(`(async()=>{const t=performance.now();${e};document.body.offsetHeight;return performance.now()-t})()`));
  const abre = async nom => {
    await S.get('_n?cero=1'); await P.ir(S.u); await P.hasta("document.getElementById('iPin')", 60000); R[nom + ': sale la contraseña (ms)'] = Math.round(await P.js('window.__pin'));
    await P.hasta("typeof D!=='undefined'&&(!D.pend0||1)", 1000); await espera(2500);                                     // lo que se tarda en escribirla
    const t = await P.js(`(()=>{document.getElementById('iPin').value='${PIN}';window.__t=performance.now();document.getElementById('pinOk').click();return 1})()`);
    await P.hasta('window.__vista>0', 60000); R[nom + ': de pulsar a ver el diario (ms)'] = Math.round(await P.js('window.__vista-window.__t')); await espera(1500); R[nom + ': descarga'] = await pet();
  };
  await abre('1ª vez'); await espera(1500); await P.ir('about:blank'); await abre('Las siguientes');
  R['entradas'] = await P.js('D.entradas.length');
  R['pasar a otra pantalla: calendario (ms)'] = await mide("ir('calendario')"); R['fotos (ms)'] = await mide("ir('fotos')"); R['línea de tiempo (ms)'] = await mide("ir('linea')");
  R['buscar, 1ª vez (ms)'] = await mide("buscar('parque lluvia')"); R['buscar, después (ms)'] = await mide("buscar('parque lluvi')");
  R['saltar a 2005 (ms)'] = await mide("ir('linea');$('saltar').value='2005-03-01';$('saltar').onchange()");
  await P.js("(ir('linea'),1)"); await S.get('_n?cero=1');
  await P.js("(leer(D.entradas.find(e=>D.fotos[e.id]).id),1)"); await espera(1500); R['leer una entrada: descarga'] = await pet();
  await P.js("(cerrarCapa(),nueva(),$('eT').value='Prueba de velocidad',$('eX').innerHTML='<div>Hola</div>',E.cambio=true,1)"); await S.get('_n?cero=1');
  await P.js("(()=>{window.__t=performance.now();window.__fin=0;const c=$('capa');new MutationObserver((m,o)=>{if(c.style.display==='none'){window.__fin=performance.now();o.disconnect()}}).observe(c,{attributes:true});guardar(true)})()"); await P.hasta('window.__fin>0', 20000);
  R['guardar una entrada (ms)'] = Math.round(await P.js('window.__fin-window.__t')); await espera(1500); R['guardar: descarga'] = await pet();
  await P.js("(()=>{const h=n=>new Promise(r=>{const c=document.createElement('canvas');c.width=1600;c.height=1200;const x=c.getContext('2d');for(let i=0;i<400;i++){x.fillStyle='hsl('+(i*37+n*50)%360+',70%,50%)';x.fillRect(Math.random()*1600,Math.random()*1200,200,150)}c.toBlob(b=>r(new File([b],'f'+n+'.jpg',{type:'image/jpeg'})),'image/jpeg',.8)});nueva();$('eT').value='Con fotos';E.cambio=true;return Promise.all([1,2,3,4,5,6,7,8].map(h)).then(f=>{anadeFotos(f)})})()");
  await P.hasta('E&&E.fotos.length===8&&!E.preparando', 60000);
  await P.js("(()=>{window.__t=performance.now();window.__fin=0;const c=$('capa');new MutationObserver((m,o)=>{if(c.style.display==='none'){window.__fin=performance.now();o.disconnect()}}).observe(c,{attributes:true});guardar(true)})()"); await P.hasta('window.__fin>0', 60000);
  R['guardar con 8 fotos (ms)'] = Math.round(await P.js('window.__fin-window.__t')); await espera(4000); await S.get('_n?cero=1');
  await P.js("(Object.defineProperty(document,'hidden',{value:true,configurable:true}),document.dispatchEvent(new Event('visibilitychange')),1)");
  await P.js("(D.config.bloqueo_min=99,window.__dn=Date.now,Date.now=()=>window.__dn()+180000,Object.defineProperty(document,'hidden',{value:false,configurable:true}),document.dispatchEvent(new Event('visibilitychange')),Date.now=window.__dn,1)"); await espera(6000); R['volver a la app tras 3 min: descarga'] = await pet();
  console.log((MOVIL ? 'MÓVIL' : 'ORDENADOR') + ' — ' + (WEB || 'esta carpeta')); Object.keys(R).forEach(k => console.log('  ' + k.padEnd(52) + R[k])); if (P.errores.length) console.log('ERRORES', P.errores);
  await N.cierra(); S.cierra(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
