/* Un Postgres de verdad dentro de Node (PGlite) con las tablas y funciones de Mi Diario y datos INVENTADOS: para probar sin tocar nada real.
   El SQL se coge del repo privado mis-tareas (carpeta hermana), el mismo que se aplica en Supabase. */
'use strict';
const fs = require('fs'), path = require('path');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const SQL = process.env.DIARIO_SQL || path.join(__dirname, '..', '..', 'mis-tareas', 'supabase');
const lee = f => fs.readFileSync(path.join(SQL, f), 'utf8');

/* números al azar que salen siempre igual */
function azar(s) { return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const uid = r => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(r() * 16).toString(16));
const PAL = 'casa parque café tarde lluvia paseo abuela cumpleaños montaña bicicleta comida música tren playa verano invierno amigos libro cocina jardín mañana noche sol viento camino pueblo mercado foto risa sueño'.split(' ');
const frase = (r, n) => { let s = ''; while (s.length < n) s += PAL[Math.floor(r() * PAL.length)] + ' '; return s.trim(); };

/* mismo tamaño que el diario de verdad: 3.369 entradas (~110 letras cada una, alguna larga) y 4.631 fotos */
function datos(nE, nF, diario) {
  const r = azar(7), E = [], F = [], fin = Date.UTC(2026, 11, 28, 10), ini = Date.UTC(2004, 5, 13);
  for (let i = 0; i < nE; i++) {
    const d = new Date(ini + (fin - ini) * i / nE + r() * 3e6).toISOString(), l = i % 97 === 0 ? 4000 : 60 + r() * 60, gps = r() < .5;
    E.push({ id: uid(r), diario_id: diario, fecha: d, titulo: r() < .5 ? 'Inventada ' + i + ' ' + PAL[i % PAL.length] : '', texto: '<div>' + frase(r, l) + '</div>', etiquetas: r() < .3 ? [PAL[i % 12]] : [], personas: r() < .2 ? ['Persona ' + i % 9] : [],
      lugar: gps ? 'Pueblo inventado ' + i % 60 : '', lat: gps ? 39 + r() * 3 : null, lng: gps ? -3 + r() * 3 : null, tiempo: gps ? { max: 21.4, min: 11.2, codigo: 2, dia: d.slice(0, 10), fuente: 'open-meteo' } : null, origen: 'diarium', origen_id: 'Diarium_' + d.slice(0, 10) + '_' + i + '.json', creada: d, editada: d, borrada: i % 700 === 3 ? d : null });
  }
  for (let i = 0; i < nF; i++) { const e = E[Math.floor(r() * nE)], id = uid(r); F.push({ id, entrada_id: e.id, drive_id: '1' + uid(r).replace(/-/g, ''), mini: e.fecha.slice(0, 4) + '/' + e.id + '/' + id + '.jpg', nombre: 'media/' + e.origen_id.slice(0, -5) + '/IMG_' + i + '.jpg', mime: 'image/jpeg', ancho: 2560, alto: 1920, tam: 900000, orden: i % 5 }); }
  return { E, F };
}
async function mete(db, t, L, trozo) {
  if (!L.length) return; const k = Object.keys(L[0]);
  for (let i = 0; i < L.length; i += trozo || 500) await db.query(`insert into public.${t} (${k}) select ${k} from jsonb_populate_recordset(null::public.${t}, $1)`, [JSON.stringify(L.slice(i, i + (trozo || 500)))]);
}
async function base(o) {
  o = Object.assign({ entradas: 3369, fotos: 4631, sync: true, pin: '' }, o);
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create schema extensions; create schema storage;
    create extension pgcrypto schema extensions;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function public.mt_soy_yo() returns boolean language sql stable as $$ select coalesce(auth.jwt() ->> 'email', '') = 'prueba@ejemplo.test' $$;
    create function public.mt_sesion_reciente() returns boolean language sql stable as $$ select coalesce((select max((e->>'timestamp')::bigint) from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) e), 0) > extract(epoch from now()) - 600 $$;
    create table public.seguridad (id text primary key, hash text, intentos int not null default 0, actualizado timestamptz default now()); alter table public.seguridad enable row level security;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (bucket_id text, name text); alter table storage.objects enable row level security;
    grant usage on schema public, auth, extensions to anon, authenticated, service_role;`);
  await db.exec(lee('08_diario.sql'));
  const diario = (await db.query('select id from diario_diarios')).rows[0].id, d = datos(o.entradas, o.fotos, diario);
  await mete(db, 'diario_entradas', d.E); await mete(db, 'diario_fotos', d.F);
  await db.exec(lee('09_diario_num.sql')); await db.exec(lee('10_diario_contrasena.sql'));
  if (o.sync) { const s = lee('13_diario_sincronizar.sql'); await db.exec(s); await db.exec(s); }   // dos veces: se puede repetir sin estropear nada
  if (o.pin) await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ email: 'prueba@ejemplo.test', amr: [{ timestamp: Math.floor(Date.now() / 1000) }] })]).then(() => db.query('select mt_diario_pin_poner($1)', [o.pin])).then(() => db.query(`select set_config('request.jwt.claims', '', false)`));
  let cola = Promise.resolve();
  const enFila = f => { const p = cola.then(f, f); cola = p.catch(() => {}); return p; };
  /* como lo haría la API: con el papel y el token de quien llama ('yo' | 'reciente' | 'otro' | 'nadie') */
  const como = (quien, f) => enFila(() => db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [quien === 'nadie' ? '' : JSON.stringify({ email: quien === 'otro' ? 'otro@ejemplo.test' : 'prueba@ejemplo.test', amr: [{ timestamp: Math.floor(Date.now() / 1000) - (quien === 'reciente' ? 5 : 90000) }] })]);
    await tx.exec('set local role ' + (quien === 'nadie' ? 'anon' : quien === 'copia' ? 'service_role' : 'authenticated'));
    return f(tx);
  }));
  const sql = (q, p) => enFila(() => db.query(q, p).then(r => r.rows));
  return { db, como, sql, diario };
}
module.exports = { base, azar, uid };
