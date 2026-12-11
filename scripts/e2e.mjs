/**
 * Arranca el servidor estático, espera a que responda, ejecuta Cypress y
 * apaga el servidor pase lo que pase.
 *
 * Se escribió a mano en lugar de usar `start-server-and-test` porque esa
 * herramienta mata el árbol de procesos con `wmic.exe`, que Windows 11 ya no
 * incluye: la suite terminaba con `spawn wmic.exe ENOENT` y dejaba el servidor
 * encendido ocupando el puerto. Aquí se mata el proceso hijo directamente.
 *
 *   node scripts/e2e.mjs [puerto] [--abrir]
 */
import { spawn } from 'node:child_process';
import { setTimeout as esperar } from 'node:timers/promises';

const puerto = Number(process.argv[2] ?? 8200);
const abrir = process.argv.includes('--abrir');
const base = `http://localhost:${puerto}`;

const servidor = spawn(process.execPath, ['scripts/servidor-estatico.mjs', 'www', String(puerto)], {
  stdio: 'inherit',
});

const apagar = () => {
  if (!servidor.killed) {
    servidor.kill();
  }
};
process.on('exit', apagar);
process.on('SIGINT', () => process.exit(130));

async function esperarServidor(intentos = 40) {
  for (let i = 0; i < intentos; i += 1) {
    try {
      const respuesta = await fetch(base, { signal: AbortSignal.timeout(2_000) });
      if (respuesta.ok) {
        return;
      }
    } catch {
      // Todavía no levanta.
    }
    await esperar(250);
  }
  throw new Error(`El servidor no respondió en ${base}`);
}

await esperarServidor();

// Se invoca el binario de Cypress con el propio Node en lugar de `npx`: en
// Windows, `npx.cmd` necesita intérprete de comandos y Node 24 lo rechaza con
// `spawn EINVAL`.
const cypress = spawn(
  process.execPath,
  ['node_modules/cypress/bin/cypress', abrir ? 'open' : 'run', '--config', `baseUrl=${base}`],
  { stdio: 'inherit' },
);

cypress.on('exit', (codigo) => {
  apagar();
  process.exit(codigo ?? 1);
});
