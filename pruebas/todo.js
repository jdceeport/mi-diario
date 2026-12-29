/* Todas las pruebas a la vez, con datos inventados.   node pruebas/todo.js */
'use strict';
const { spawn } = require('child_process'), path = require('path');
Promise.all(['probar-sql', 'probar-guardar', 'probar-ficha', 'probar-pantallas'].map(n => new Promise(r => { let s = ''; const p = spawn(process.execPath, [path.join(__dirname, n + '.js')].concat(n === 'probar-pantallas' ? process.argv.slice(2) : [])); p.stdout.on('data', d => { s += d; }); p.stderr.on('data', d => { s += d; }); p.on('exit', c => { console.log(s.trim()); r(c); }); }))).then(l => process.exit(l.some(Boolean) ? 1 : 0));
