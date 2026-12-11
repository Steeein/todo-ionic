/**
 * Arranca el servidor de Appium con el SDK de Android ya localizado.
 *
 * Appium no busca el SDK: exige que `ANDROID_HOME` esté exportada en el
 * proceso del servidor, y en un equipo sin Android Studio instalado a nivel de
 * sistema esa variable no existe. Este arranque la deduce de la ubicación
 * habitual del SDK y falla con un mensaje claro si no la encuentra, en lugar
 * de dejar que el error aparezca a mitad de la primera prueba.
 *
 *   node scripts/appium.mjs [puerto]
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const puerto = process.argv[2] ?? '4723';

const candidatos = [
  process.env.ANDROID_HOME,
  process.env.ANDROID_SDK_ROOT,
  join(homedir(), 'Android', 'Sdk'),
  join(homedir(), 'AppData', 'Local', 'Android', 'Sdk'),
  join(homedir(), 'Library', 'Android', 'sdk'),
].filter(Boolean);

const sdk = candidatos.find((ruta) => existsSync(join(ruta, 'platform-tools')));
if (!sdk) {
  console.error('No se encontró el SDK de Android. Exporta ANDROID_HOME y vuelve a intentarlo.');
  console.error(`Rutas probadas:\n  ${candidatos.join('\n  ')}`);
  process.exit(2);
}

console.log(`SDK de Android: ${sdk}`);

const appium = resolve('node_modules/appium/index.js');
const servidor = spawn(process.execPath, [appium, '--port', puerto], {
  stdio: 'inherit',
  env: { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk },
});

servidor.on('exit', (codigo) => process.exit(codigo ?? 0));
