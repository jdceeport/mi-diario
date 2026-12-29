/* Lo que comparten las pruebas: un marcador de aciertos y fallos, y abrir el diario inventado */
'use strict';
const { navegador, servidor, espera } = require('./navegador.js');
const PIN = 'inventada1';
function marcador(nom) {
  let bien = 0; const mal = [];
  return { ok(si, que, mas) { if (si) bien++; else { mal.push(que); console.log('  ✗ ' + que + (mas !== undefined ? ' → ' + JSON.stringify(mas).slice(0, 400) : '')); } },
    fin() { console.log((mal.length ? '❌ ' : '✅ ') + nom + ': ' + bien + ' bien, ' + mal.length + ' mal'); return mal.length ? 1 : 0; } };
}
async function abre(P, S, pin = PIN) {
  await P.ir(S.u); if (pin) { await P.hasta("document.getElementById('iPin')", 20000, 'la contraseña'); await P.js(`($('iPin').value='${pin}',$('pinOk').click(),1)`); }
  await P.hasta("MOTOR.abierto&&$('app').style.display!=='none'&&$('candado').style.display==='none'", 20000, 'el diario abierto');
}
const quieto = P => P.hasta("(MOTOR.error&&!MOTOR.enviando&&(MOTOR.error='',envia()),1)&&!Object.keys(COLA).length&&!MOTOR.enviando&&!MOTOR.trayendo", 15000, 'todo enviado');
async function corre(nom, puerto, f, o = {}) {
  const M = marcador(nom), pin = o.pin === undefined ? PIN : o.pin;
  const S = await servidor(puerto, o.retraso || 5, null, pin, Object.assign({ ENTRADAS: '400', FOTOS: '500' }, o.env)), N = await navegador(); let s = 1;
  const tope = setTimeout(() => { console.log('❌ ' + nom + ': se ha quedado parado'); process.exit(1); }, 150000);
  try { await f({ S, N, M, ok: M.ok, espera, PIN }); s = M.fin(); } catch (e) { M.fin(); console.log('❌ ' + nom + ' se ha parado: ' + e.stack); }
  clearTimeout(tope); await N.cierra(); S.cierra(); process.exit(s);
}
module.exports = { marcador, abre, quieto, corre, espera, PIN };
