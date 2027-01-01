# 📔 Mi Diario

Web en https://jdceeport.github.io/mi-diario/ (instalable en el móvil y el PC).

- Datos: Supabase personal «mis-tareas», tablas `diario_diarios`, `diario_entradas`, `diario_fotos`, `diario_config` (SQL en el repo privado mis-tareas, `supabase/08_…`, `09_…`, `10_…` y `13_diario_sincronizar.sql`). Solo entra tu cuenta (`mt_soy_yo()`).
- Contraseña: la comprueba Supabase (`mt_diario_pin_*`, tabla `seguridad`, fila `diario`); 5 fallos = volver a entrar con Google.
- Miniaturas de las fotos: Storage, bucket privado `diario` (AAAA/entrada/foto.jpg).
- Fotos originales: Google Drive › Mi Diario › Fotos › AAAA, a través del Ayudante de Mis Tareas (`ayudante/Diario.gs` en mis-tareas). Mientras no se han subido esperan en el aparato (IndexedDB) y se reintentan solas.
- «Dictar a texto» (y «Pasar a texto» en las notas de voz): la página manda el audio a Gemini con la clave que da la función «conocimientos» de Supabase (`acceso_gemini`, solo para el dueño). Si un modelo tarda (15 s y 1 s más por cada 10 s de nota), se pide también al siguiente y vale la primera respuesta. El audio se queda en la entrada.
- Sin build: se edita directamente `index.html`, `app.js` (pantallas), `motor.js` (datos), `extras.js` y `estilos.css`. Al publicar, subir el `?v=` de lo cambiado en `index.html` y el número de `CACHE` en `sw.js`.

## Cómo se guardan y se traen los datos (`motor.js`)

- Al abrir se pide solo lo que ha cambiado desde la última vez (`diario_sync`); la contraseña sale al momento y los datos llegan mientras se escribe.
- En el aparato queda una copia de los textos **cifrada**. Su llave la da Supabase (`diario_abrir`) solo con la contraseña bien puesta y no se guarda en el aparato. Por eso, sin conexión no se puede leer el diario, pero sí escribir.
- Guardar apunta el cambio en una cola del aparato (también cifrada) y se envía por detrás. Si otro aparato ha cambiado la misma entrada, se juntan los dos cambios.
- Los borradores a medio escribir (`diario-borrador-…`) y las fotos vistas están en el aparato sin cifrar, como ya estaban. «Cerrar sesión» quita la copia y las fotos vistas; lo que falte por enviar y los borradores se quedan.

## Pruebas (datos inventados, no tocan nada real)

`npm install` una vez y luego:

- `node pruebas/todo.js`: todas a la vez (base de datos, guardar y sincronizar, ficha, pantallas).
- `node pruebas/medir.js` (y `node pruebas/medir.js . movil`): tiempos y descargas. Lanzarlo solo.
- `node pruebas/servidor-local.js`: la web con datos inventados en http://localhost:8140/.

Necesitan la carpeta `mis-tareas` al lado (de ahí sale el SQL) y Chrome.
