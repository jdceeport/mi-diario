/* La web de verdad (con el supabase.js de verdad) y una «nube» local con datos inventados, para verla en el navegador sin entrar ni tocar nada real.
     node pruebas/servidor-local.js [puerto] [retraso de red en ms] [carpeta de la web] [contraseña inventada]     →  http://localhost:8140/
   Mandos:  /_corte?si=1 (sin internet)  ·  /_n[?cero=1] (peticiones hechas)  ·  /_sql?q=… (mira o cambia la base inventada)  ·  /_falla?que=storage&n=2 */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const { base } = require('./base.js');
const PUERTO = Number(process.argv[2] || 8140), RETRASO = Number(process.argv[3] || 0), WEB = path.resolve(process.argv[4] || path.join(__dirname, '..')), PIN = process.argv[5] || '';
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png' };
const FOTO = fs.readFileSync(path.join(__dirname, '..', 'icon-512.png'));
const pausa = ms => new Promise(r => setTimeout(r, ms));
const COL = /^[a-z_]+$/;
(async () => {
  const B = await base({ sync: process.env.SIN_SYNC !== '1', pin: PIN, entradas: Number(process.env.ENTRADAS || 3369), fotos: Number(process.env.FOTOS || 4631) });
  let pet = [], corte = false, falla = { que: '', n: 0, tras: false }, retraso = RETRASO, reciente = false; const minis = new Map(), drive = [];
  /* filtros de PostgREST → SQL */
  function donde(u, P) {
    const w = []; u.searchParams.forEach((v, k) => {
      if (/^(select|order|offset|limit|columns|on_conflict)$/.test(k)) return; if (!COL.test(k)) throw new Error('columna ' + k);
      let m; if ((m = /^in\.\((.*)\)$/.exec(v))) { P.push(m[1].split(',').map(x => x.replace(/^"|"$/g, ''))); w.push(`${k}::text = any($${P.length})`); }
      else if (v === 'is.null') w.push(k + ' is null');
      else if ((m = /^(eq|gt|gte|lt|lte|like)\.([\s\S]*)$/.exec(v))) { P.push(m[2]); w.push(`${k} ${{ eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like' }[m[1]]} $${P.length}`); }
      else throw new Error('filtro ' + v);
    }); return w.length ? ' where ' + w.join(' and ') : '';
  }
  async function tabla(q, u, t, cuerpo) {
    if (!/^diario_[a-z]+$/.test(t)) return [200, []];
    const quien = reciente ? 'reciente' : 'yo', P = [], quiere = /return=representation/.test(q.headers.prefer || '');
    return B.como(quien, async tx => {
      if (q.method === 'GET') {
        const w = donde(u, P), ord = (u.searchParams.get('order') || '').split(',').filter(Boolean).map(x => { const [c, d] = x.split('.'); if (!COL.test(c)) throw new Error('orden'); return c + (d === 'desc' ? ' desc' : ''); }).join(', ');
        const cs = (u.searchParams.get('select') || '*').replace(/\s/g, ''); if (!/^[a-z_,*]+$/.test(cs)) throw new Error('select');
        return [200, (await tx.query(`select coalesce(jsonb_agg(to_jsonb(x)), '[]') j from (select ${cs} from ${t}${w}${ord ? ' order by ' + ord : ''} limit ${Math.min(1000, Number(u.searchParams.get('limit') || 1000))} offset ${Number(u.searchParams.get('offset') || 0)}) x`, P)).rows[0].j];
      }
      if (q.method === 'POST') {
        const L = [].concat(JSON.parse(cuerpo)), ks = [...new Set(L.flatMap(Object.keys))], pk = t === 'diario_config' ? 'clave' : 'id'; if (!ks.every(k => COL.test(k))) throw new Error('columna');
        const up = /merge-duplicates/.test(q.headers.prefer || '');
        const r = (await tx.query(`insert into ${t} (${ks}) select ${ks} from jsonb_populate_recordset(null::${t}, $1)${up ? ` on conflict (${pk}) do update set ${ks.map(k => k + '=excluded.' + k)}` : ''} returning to_jsonb(${t}.*) j`, [JSON.stringify(L)])).rows.map(x => x.j);
        return [201, quiere ? r : null];
      }
      if (q.method === 'PATCH') { const o = JSON.parse(cuerpo), ks = Object.keys(o); if (!ks.every(k => COL.test(k))) throw new Error('columna'); P.push(cuerpo); const w = donde(u, P);
        const r = (await tx.query(`update ${t} set (${ks}) = (select ${ks} from jsonb_populate_record(null::${t}, $1))${w} returning to_jsonb(${t}.*) j`.replace(/set \((\w+)\) =/, 'set $1 ='), P)).rows.map(x => x.j); return [200, quiere ? r : null]; }
      if (q.method === 'DELETE') { const w = donde(u, P); if (!w) throw new Error('borrado sin filtro'); await tx.query(`delete from ${t}${w}`, P); return [204, null]; }
      return [405, {}];
    });
  }
  http.createServer((q, r) => { const trozos = []; q.on('data', x => trozos.push(x)); q.on('end', async () => {
    const u = new URL(q.url, 'http://x'), cuerpo = Buffer.concat(trozos), p = u.pathname;
    const sale = (s, x) => { let b = x == null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(x)); const h = { 'Content-Type': 'application/json' }; if (b.length > 400) { b = zlib.gzipSync(b); h['Content-Encoding'] = 'gzip'; } h['Content-Length'] = b.length; if (s === 204) delete h['Content-Length']; r.writeHead(s, h); r.end(b); if (pet.length) pet[pet.length - 1].b = (pet[pet.length - 1].b || 0) + b.length; };
    try {
      if (p === '/_n') { const x = pet; if (u.searchParams.has('cero')) pet = []; r.writeHead(200); return r.end(JSON.stringify(x)); }
      if (p === '/_corte') { corte = u.searchParams.get('si') === '1'; r.writeHead(200); return r.end('{}'); }
      if (p === '/_red') { retraso = Number(u.searchParams.get('ms')); r.writeHead(200); return r.end('{}'); }
      if (p === '/_reciente') { reciente = u.searchParams.get('si') === '1'; r.writeHead(200); return r.end('{}'); }
      if (p === '/_falla') { falla = { que: u.searchParams.get('que'), n: Number(u.searchParams.get('n') || 1), tras: u.searchParams.get('tras') === '1' }; r.writeHead(200); return r.end('{}'); }
      if (p === '/_drive') { r.writeHead(200); return r.end(JSON.stringify(drive)); }
      if (p === '/_minis') { r.writeHead(200); return r.end(JSON.stringify([...minis.keys()])); }
      if (p === '/_sql') { r.writeHead(200); return r.end(JSON.stringify(await B.sql(u.searchParams.get('q')))); }
      if (corte) return q.socket.destroy();                                 // como si no hubiera internet
      const api = /^\/(rest|storage|auth|ayudante)/.test(p);
      if (api) {
        pet.push({ m: q.method, p: p + (u.search || '').slice(0, 160) }); const falla_ = falla.n > 0 && falla.que && (q.method + ' ' + p).includes(falla.que);
        if (falla_) falla.n--;
        if (falla_ && !falla.tras) { await pausa(retraso); return q.socket.destroy(); }
        await pausa(retraso);
        const manda = falla_ ? () => q.socket.destroy() : sale;             // «tras»: el servidor lo hace, pero la respuesta se pierde
        if (p.startsWith('/rest/v1/rpc/')) {
          const f = p.slice(13), a = JSON.parse(cuerpo.toString() || '{}'), k = Object.keys(a); if (!/^mt_soy_yo$|^mt_diario_pin_|^diario_/.test(f)) return manda(404, { message: 'no existe ' + f });
          try { return manda(200, await B.como(reciente ? 'reciente' : 'yo', async tx => (await tx.query(`select to_jsonb(public.${f}(${k.map((x, i) => x + ' => $' + (i + 1))})) j`, k.map(x => a[x]))).rows[0].j)); } catch (e) { return manda(/does not exist/.test(e.message) ? 404 : 400, { message: e.message, code: e.code }); }
        }
        if (p.startsWith('/rest/v1/')) { try { const [s, x] = await tabla(q, u, p.slice(9), cuerpo.toString()); return manda(s, x); } catch (e) { return manda(e.code === '23505' ? 409 : 400, { message: e.message, code: e.code }); } }
        if (p === '/storage/v1/object/sign/diario') return manda(200, JSON.parse(cuerpo).paths.map(x => ({ path: x, error: null, signedURL: '/object/sign/diario/' + x + '?token=' + Math.random().toString(36).slice(2) })));
        if (q.method === 'GET' && p.startsWith('/storage/v1/object/sign/diario/')) { const x = minis.get(decodeURIComponent(p.slice(31))) || FOTO; pet[pet.length - 1].b = x.length; r.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600', 'Access-Control-Allow-Origin': '*' }); return r.end(x); }
        if (q.method === 'DELETE' && p.startsWith('/storage/v1/object/')) { const L = JSON.parse(cuerpo).prefixes; L.forEach(x => minis.delete(x)); return manda(200, L.map(name => ({ name }))); }
        if (p.startsWith('/storage/v1/object/list/')) return manda(200, [...minis.keys()].filter(x => x.startsWith(JSON.parse(cuerpo).prefix + '/')).map(x => ({ name: x.split('/').pop() })));
        if (/^(POST|PUT)$/.test(q.method) && /^\/storage\/v1\/object\/diario/.test(p)) { const k = decodeURIComponent(p.replace(/^\/storage\/v1\/object\/[^/]+\//, '')); minis.set(k, FOTO); return manda(200, { Key: k, Id: 'x' }); }
        if (p === '/ayudante') { const b = JSON.parse(cuerpo); return manda(200, { resultados: b.acciones.map(a => { drive.push({ accion: a.accion, id: a.id, file_id: a.file_id }); return a.accion === 'diarioSubir' ? { id: a.id, drive_id: 'dr_' + a.id } : a.accion === 'diarioVer' ? { mime: 'image/png', datos: FOTO.toString('base64') } : a.accion === 'papelera' ? { ok: true } : { ok: true, eventos: [] }; }) }); }
        return manda(404, { message: 'sin hacer: ' + p });
      }
      const n = p === '/' ? 'index.html' : p.slice(1), a = path.join(WEB, n); if (!a.startsWith(WEB) || /pruebas|node_modules|\.git/.test(n) || !fs.existsSync(a)) return sale(404, {});
      let s = fs.readFileSync(a);
      if (n === 'app.js') s = String(s).replace(/var SB_URL = '[^']+'/, 'var SB_URL = location.origin').replace(/var AYUDANTE_URL = '[^']+'/, "var AYUDANTE_URL = location.origin + '/ayudante'").replace("location.protocol === 'https:'", 'true');
      if (n === 'sw.js') s = String(s).replace("if (req.method !== 'GET') return;", "if (req.method !== 'GET' || /^\\/(rest|storage|auth|ayudante|_)/.test(new URL(req.url).pathname)) return;");   // aquí la nube está en la misma dirección que la web; en la de verdad, no
      if (n === 'index.html') s = String(s).replace('<script src="supabase.js"', `<script>if(!localStorage.getItem('sin-sesion')&&!localStorage.getItem('diario-auth'))localStorage.setItem('diario-auth',JSON.stringify({access_token:'a.b.c',refresh_token:'r',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+864000,user:{id:'yo',email:'prueba@ejemplo.test'}}))</script><script src="supabase.js"`);
      s = zlib.gzipSync(s); r.writeHead(200, { 'Content-Type': (TIPOS[path.extname(n)] || 'application/octet-stream') + '; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'max-age=600' }); r.end(s);
    } catch (e) { console.error(e); try { sale(500, { message: e.message }); } catch (x) {} }
  }); }).listen(PUERTO, () => console.log('http://localhost:' + PUERTO + '/  (retraso ' + RETRASO + ' ms, ' + WEB + ')'));
})();
