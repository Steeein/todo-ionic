/**
 * Servidor estático mínimo para las pruebas de extremo a extremo.
 *
 * Cypress se ejecuta contra la compilación de producción (`www/`) y no contra
 * `ng serve`. Dos razones:
 *
 *  1. Se prueba exactamente el paquete que se instala en el dispositivo, con
 *     los mismos nombres de archivo y los mismos estilos empaquetados.
 *  2. El servidor de desarrollo reempaqueta las dependencias al vuelo (Vite) y
 *     deja los estilos de los componentes de Ionic fuera del documento, de modo
 *     que la aplicación se ve sin formato. Es un detalle del entorno de
 *     desarrollo, no de la aplicación, pero arruina las capturas de evidencia.
 *
 * No usa ninguna dependencia: Node basta.
 *
 *   node scripts/servidor-estatico.mjs [carpeta] [puerto]
 */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const carpeta = resolve(process.argv[2] ?? 'www');
const puerto = Number(process.argv[3] ?? 8100);

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

async function archivoDe(url) {
  const ruta = decodeURIComponent(new URL(url, 'http://localhost').pathname);
  // `normalize` evita que un ".." saque al servidor de la carpeta publicada.
  const candidato = join(carpeta, normalize(ruta).replace(/^(\.\.[/\\])+/, ''));
  if (!candidato.startsWith(carpeta)) {
    return join(carpeta, 'index.html');
  }
  try {
    const info = await stat(candidato);
    if (info.isFile()) {
      return candidato;
    }
  } catch {
    // Ruta de Angular: la resuelve el enrutador en el navegador.
  }
  return join(carpeta, 'index.html');
}

createServer(async (peticion, respuesta) => {
  const archivo = await archivoDe(peticion.url ?? '/');
  respuesta.writeHead(200, {
    'Content-Type': TIPOS[extname(archivo)] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  createReadStream(archivo).pipe(respuesta);
}).listen(puerto, () => {
  console.log(`Sirviendo ${carpeta} en http://localhost:${puerto}`);
});
