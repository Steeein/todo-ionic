/**
 * Ejecuta la suite de Appium sobre varios emuladores, uno detrás de otro.
 *
 * Esta es la matriz de compatibilidad del trabajo: la misma aplicación y las
 * mismas nueve pruebas sobre Android 11, 14 y 16, y sobre un tamaño de
 * pantalla de tablet. Probar en una sola versión no dice gran cosa: los
 * permisos, el WebView y la gestión de memoria cambian bastante entre ellas.
 *
 * Para cada emulador: lo arranca, espera a que termine de iniciar, instala el
 * APK, corre la suite, guarda capturas y Logcat en su propia carpeta y apaga
 * el emulador antes de pasar al siguiente (así nunca hay dos compitiendo por
 * la CPU, que es la causa habitual de que estas pruebas se vuelvan
 * caprichosas).
 *
 *   node scripts/matriz-movil.mjs [--puerto 4723]
 *
 * Requisitos: el servidor de Appium en marcha (`npm run appium`) y el APK
 * compilado (`npm run build && npx cap sync android && cd android && ./gradlew assembleDebug`).
 */
import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const ejecutar = promisify(execFile);
const pausa = (ms) => new Promise((listo) => setTimeout(listo, ms));

const PUERTO = Number(process.env.APPIUM_PORT ?? 4723);
const SERIE = process.env.UDID ?? 'emulator-5554';

/** Matriz de dispositivos. El orden va de la versión más antigua a la más nueva. */
const MATRIZ = [
  { avd: 'MisTareas_API30_Pixel4', etiqueta: 'android-11-api30-pixel4' },
  { avd: 'MisTareas_API34_Pixel6', etiqueta: 'android-14-api34-pixel6' },
  { avd: 'MisTareas_API36_Pixel7', etiqueta: 'android-16-api36-pixel7' },
  { avd: 'MisTareas_API36_Tablet', etiqueta: 'android-16-api36-tablet' },
];

// Permite repetir sólo algunos dispositivos: `node scripts/matriz-movil.mjs api36`
const filtros = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const seleccion = filtros.length
  ? MATRIZ.filter((d) => filtros.some((f) => d.avd.toLowerCase().includes(f.toLowerCase())))
  : MATRIZ;

if (!seleccion.length) {
  console.error(`Ningún emulador coincide con: ${filtros.join(', ')}`);
  process.exit(2);
}

const sdk = [
  process.env.ANDROID_HOME,
  process.env.ANDROID_SDK_ROOT,
  join(homedir(), 'Android', 'Sdk'),
  join(homedir(), 'AppData', 'Local', 'Android', 'Sdk'),
].find((ruta) => ruta && existsSync(join(ruta, 'platform-tools')));

if (!sdk) {
  console.error('No se encontró el SDK de Android.');
  process.exit(2);
}

const adb = join(sdk, 'platform-tools', 'adb.exe');
const emulador = join(sdk, 'emulator', 'emulator.exe');

async function apagarEmulador() {
  await ejecutar(adb, ['-s', SERIE, 'emu', 'kill']).catch(() => undefined);
  await pausa(4_000);
}

async function arrancarEmulador(avd) {
  const proceso = spawn(
    emulador,
    ['-avd', avd, '-no-snapshot-load', '-no-boot-anim', '-gpu', 'swiftshader_indirect'],
    { detached: true, stdio: 'ignore' },
  );
  proceso.unref();

  // `wait-for-device` sólo espera a que exista; el arranque real se comprueba
  // con la propiedad del sistema.
  await ejecutar(adb, ['-s', SERIE, 'wait-for-device'], { timeout: 300_000 });
  for (let intento = 0; intento < 150; intento += 1) {
    const { stdout } = await ejecutar(adb, ['-s', SERIE, 'shell', 'getprop', 'sys.boot_completed']).catch(
      () => ({ stdout: '' }),
    );
    if (stdout.trim() === '1') {
      await pausa(5_000);
      return true;
    }
    await pausa(2_000);
  }
  return false;
}

function correrSuite(avd, etiqueta) {
  return new Promise((listo) => {
    const suite = spawn(process.execPath, ['e2e-movil/pruebas-appium.mjs'], {
      stdio: 'inherit',
      env: { ...process.env, AVD: avd, UDID: SERIE, ETIQUETA: etiqueta, APPIUM_PORT: String(PUERTO) },
    });
    suite.on('exit', (codigo) => listo(codigo ?? 1));
  });
}

const resumen = [];

for (const { avd, etiqueta } of seleccion) {
  console.log(`\n=== ${avd} ===`);
  await apagarEmulador();

  const arrancado = await arrancarEmulador(avd);
  if (!arrancado) {
    console.log(`  El emulador ${avd} no terminó de arrancar.`);
    resumen.push({ avd, etiqueta, estado: 'no arrancó' });
    continue;
  }

  const codigo = await correrSuite(avd, etiqueta);
  resumen.push({ avd, etiqueta, estado: codigo === 0 ? 'todas aprobadas' : 'con fallos' });
}

await apagarEmulador();

await mkdir(resolve('e2e-movil/capturas'), { recursive: true });
// El resumen se funde con el de corridas anteriores: así repetir un solo
// emulador no borra el resultado de los demás.
const ruta = resolve('e2e-movil/capturas/matriz.json');
let previo = [];
try {
  previo = JSON.parse(await readFile(ruta, 'utf8')).resumen ?? [];
} catch {
  previo = [];
}
const fundido = MATRIZ.map(({ avd, etiqueta }) =>
  resumen.find((f) => f.avd === avd) ??
  previo.find((f) => f.avd === avd) ?? { avd, etiqueta, estado: 'sin ejecutar' },
);

await writeFile(ruta, JSON.stringify({ ejecutadaEn: new Date().toISOString(), resumen: fundido }, null, 2), 'utf8');

console.log('\n--- Matriz de emuladores ---');
for (const fila of resumen) {
  console.log(`  ${fila.avd.padEnd(26)} ${fila.estado}`);
}
process.exit(resumen.every((f) => f.estado === 'todas aprobadas') ? 0 : 1);
