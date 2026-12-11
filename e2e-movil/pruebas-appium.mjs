/**
 * Pruebas de extremo a extremo sobre el dispositivo (emulador Android).
 *
 * Qué prueba esta suite y no las otras dos:
 *
 *  - Los periféricos reales: la cámara del emulador y el GPS, con el sistema
 *    operativo y sus permisos de por medio.
 *  - El comportamiento ante un corte de red provocado desde fuera de la
 *    aplicación (se apagan wifi y datos del dispositivo, no se intercepta una
 *    petición desde el navegador).
 *  - La aplicación empaquetada como APK, instalada tal cual se entrega.
 *
 * Por qué trabaja en el contexto NATIVO y no en el del WebView:
 *
 * Appium puede entrar al WebView y usar selectores CSS, pero para eso necesita
 * un Chromedriver que coincida con la versión del WebView del emulador y lo
 * descarga de internet en tiempo de ejecución. Aquí se conduce la aplicación
 * por el árbol de accesibilidad que Android expone (textos, botones y campos),
 * que es exactamente lo que ve un lector de pantalla: no hace falta descargar
 * nada, funciona en cualquier versión de Android y, de paso, comprueba que la
 * interfaz es accesible.
 *
 * Uso:
 *   npm run appium                    (en otra terminal)
 *   npm run e2e:movil
 *
 * Variables de entorno:
 *   AVD          emulador a usar          (por omisión MisTareas_API34_Pixel6)
 *   UDID         dispositivo de adb       (por omisión emulator-5554)
 *   APK          ruta del paquete         (por omisión el debug compilado)
 *   APPIUM_PORT  puerto del servidor      (por omisión 4723)
 *   ETIQUETA     sufijo para las capturas (por omisión el nombre del AVD)
 */
import { remote } from 'webdriverio';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { resolve } from 'node:path';

const AVD = process.env.AVD ?? 'MisTareas_API34_Pixel6';
/**
 * Identificador del dispositivo (`adb devices`). Se fija a propósito: si hay
 * un teléfono o una tablet real conectados al equipo, Appium podría elegirlos
 * e instalar ahí la aplicación de prueba.
 */
const UDID = process.env.UDID ?? 'emulator-5554';
const APK = resolve(process.env.APK ?? 'android/app/build/outputs/apk/debug/app-debug.apk');
const PUERTO = Number(process.env.APPIUM_PORT ?? 4723);
const ETIQUETA = process.env.ETIQUETA ?? AVD;
const CAPTURAS = resolve('e2e-movil/capturas', ETIQUETA);

const CUENTA = {
  nombre: 'Diego Pruebas',
  correo: 'movil.u3@correo.cl',
  contrasena: 'Tareas-U3-2026!',
};

/** Coordenadas conocidas (Santiago de Chile) para la prueba de GPS. */
const UBICACION = { latitude: -33.4489, longitude: -70.6693, altitude: 520 };

// --- Arnés de pruebas ------------------------------------------------------

const casos = [];
const resultados = [];

const prueba = (nombre, cuerpo) => casos.push({ nombre, cuerpo });

function afirmar(condicion, mensaje) {
  if (!condicion) {
    throw new Error(mensaje);
  }
}

// --- Utilidades sobre el dispositivo --------------------------------------

const pausa = (ms) => new Promise((listo) => setTimeout(listo, ms));

const escapar = (texto) => texto.replace(/"/g, '\\"');

const selectorTexto = (texto) => `android=new UiSelector().textContains("${escapar(texto)}")`;

/**
 * Selector del botón de verdad.
 *
 * El WebView publica cada botón dos veces: como `android.widget.Button`, con
 * sus coordenadas reales, y como `android.widget.TextView` con el mismo texto
 * pero una posición que no coincide con lo que se ve. Medido sobre el botón
 * de guardar: Button en [70,999][1010,1099] y TextView en [65,406][1015,471],
 * casi 600 píxeles más arriba. Al tocar el segundo, el dedo cae sobre otro
 * control y el botón "no hace nada", sin error ni rastro. Por eso se busca
 * primero el nodo de clase Button.
 */
const selectorBoton = (texto) =>
  `android=new UiSelector().className("android.widget.Button").textContains("${escapar(texto)}")`;

/**
 * Busca un texto en pantalla, desplazando la vista si hace falta.
 *
 * Si no lo encuentra, devuelve la vista a donde estaba. Sin eso, una búsqueda
 * fallida dejaría la pantalla a media altura y la siguiente prueba fallaría
 * por un motivo que no es el suyo: el error se propagaría de una prueba a la
 * siguiente y costaría encontrar la causa real.
 *
 * Importante: Android sólo expone a accesibilidad los nodos del WebView que
 * están en pantalla, así que "no encontrado" aquí significa "no visible", no
 * "no existe en el documento".
 */
async function buscarTexto(driver, texto, { desplazamientos = 4, tiempo = 2_000 } = {}) {
  const elemento = await driver.$(selectorTexto(texto));
  if (await elemento.isExisting()) {
    return elemento;
  }
  // Primera pasada: dar tiempo a que la vista se dibuje antes de moverla.
  await elemento.waitForExist({ timeout: tiempo }).catch(() => undefined);
  if (await elemento.isExisting()) {
    return elemento;
  }

  for (let bajadas = 1; bajadas <= desplazamientos; bajadas += 1) {
    await desplazar(driver, 'down');
    const candidato = await driver.$(selectorTexto(texto));
    if (await candidato.isExisting()) {
      return candidato;
    }
  }

  for (let subidas = 0; subidas < desplazamientos; subidas += 1) {
    await desplazar(driver, 'up');
  }
  return null;
}

async function esperarTexto(driver, texto, opciones) {
  const elemento = await buscarTexto(driver, texto, opciones);
  afirmar(elemento, `No apareció en pantalla el texto "${texto}"`);
  return elemento;
}

/**
 * Toca un texto, esperando antes a que su posición se estabilice.
 *
 * Android publica el árbol de accesibilidad del WebView con retraso: justo
 * después de cerrar el teclado, los nodos conservan las coordenadas que
 * tenían con la pantalla desplazada. Si se pulsa en ese instante, el toque
 * cae en otro sitio y la prueba falla sin dejar rastro: el botón "no hace
 * nada". Por eso se lee la posición hasta que dos lecturas seguidas
 * coinciden.
 */
/** Busca el nodo Button, desplazando la vista hasta traerlo a pantalla. */
async function buscarBoton(driver, texto, { desplazamientos = 4 } = {}) {
  for (let bajadas = 0; bajadas <= desplazamientos; bajadas += 1) {
    const boton = await driver.$(selectorBoton(texto));
    if (await boton.isExisting()) {
      return boton;
    }
    await desplazar(driver, 'down');
  }
  for (let subidas = 0; subidas < desplazamientos; subidas += 1) {
    await desplazar(driver, 'up');
  }
  return null;
}

async function tocarTexto(driver, texto, opciones) {
  // Primero se mira lo que ya está en pantalla. Desplazar a ciegas cuando el
  // botón no aparece como nodo Button cierra las hojas de acción y mueve la
  // vista: sólo se desplaza si el texto tampoco está visible.
  let boton = await driver.$(selectorBoton(texto));
  let visible = await boton.isExisting();

  if (!visible) {
    // Se espera un momento antes de dar por ausente lo que se busca: una hoja
    // de acción tarda en aparecer en el árbol, y si se desplaza la vista
    // mientras entra, el gesto la cierra y ya no vuelve.
    for (let intento = 0; intento < 10 && !visible; intento += 1) {
      visible = (await textoVisible(driver, texto)) || (await boton.isExisting());
      if (!visible) {
        await pausa(400);
      }
    }
    boton = (await boton.isExisting())
      ? boton
      : (visible ? null : await buscarBoton(driver, texto, opciones));
  }

  if (boton) {
    // Se toca por coordenadas, no con `click()`: el nodo Button lleva las
    // buenas. Antes se espera a que deje de moverse, porque tras desplazar la
    // vista o cerrar el teclado Android tarda en publicar las nuevas.
    let marco = null;
    for (let intento = 0; intento < 8; intento += 1) {
      const lectura = await boton.getAttribute('bounds').catch(() => null);
      if (lectura && lectura === marco) {
        break;
      }
      marco = lectura;
      await pausa(500);
    }

    const [x1, y1, x2, y2] = (marco?.match(/\d+/g) ?? []).map(Number);
    if ([x1, y1, x2, y2].every((n) => Number.isFinite(n))) {
      await driver.execute('mobile: clickGesture', {
        x: Math.round((x1 + x2) / 2),
        y: Math.round((y1 + y2) / 2),
      });
      return boton;
    }
    await boton.click();
    return boton;
  }

  const elemento = await esperarTexto(driver, texto, opciones);
  await elemento.click();
  return elemento;
}

/** Desplaza la pantalla completa. */
async function desplazar(driver, direccion = 'down', porcentaje = 0.8) {
  const { width, height } = await driver.getWindowSize();
  await driver.execute('mobile: scrollGesture', {
    left: Math.round(width * 0.1),
    top: Math.round(height * 0.2),
    width: Math.round(width * 0.8),
    height: Math.round(height * 0.6),
    direction: direccion,
    percent: porcentaje,
  });
}

/** Campos de texto visibles, en el orden en que aparecen en la pantalla. */
async function campos(driver) {
  return driver.$$('//android.widget.EditText');
}

/**
 * Escribe en el campo número `indice` de la pantalla y comprueba que el texto
 * llegó. La comprobación no sobra: sobre un campo de contraseña, Android
 * acepta el foco pero descarta el texto si el campo sigue enmascarado, y la
 * prueba fallaría más adelante por una razón que no es la verdadera.
 */
/**
 * Devuelve el campo número `indice`, trayéndolo a pantalla si hace falta.
 *
 * Android sólo publica en el árbol los nodos visibles, y en una tablet el
 * teclado tapa la mitad del formulario: el tercer campo sencillamente no
 * existe hasta que se cierra el teclado o se baja la vista.
 */
async function obtenerCampo(driver, indice) {
  let lista = await campos(driver);
  if (lista.length <= indice) {
    await cerrarTeclado(driver);
    lista = await campos(driver);
  }
  for (let intento = 0; lista.length <= indice && intento < 3; intento += 1) {
    await desplazar(driver, 'down', 0.3);
    lista = await campos(driver);
  }
  afirmar(lista.length > indice, `Se esperaban más de ${indice} campos, hay ${lista.length}`);
  return lista[indice];
}

async function escribirEnCampo(driver, indice, texto, { esperado = texto } = {}) {
  const campo = await obtenerCampo(driver, indice);
  await campo.click();
  await campo.clearValue().catch(() => undefined);
  await campo.addValue(texto);

  const leido = (await campo.getText().catch(() => '')) ?? '';
  // Un campo de contraseña devuelve puntos: ahí no hay nada que comparar.
  const enmascarado = leido.length > 0 && /^[•*·]+$/.test(leido);
  if (!enmascarado && !leido.includes(esperado)) {
    // Segundo intento con pulsaciones de teclado, que es lo que hace una
    // persona cuando el campo no admite que se le asigne el valor de golpe.
    // Puede fallar con caracteres que el teclado del emulador no sabe
    // sintetizar (acentos): en ese caso vale lo que ya se escribió.
    await campo.click();
    // Se vacía antes de repetir: si el primer intento sí entró y la lectura
    // estaba vieja, sin esto el campo acaba con el texto dos veces.
    await campo.clearValue().catch(() => undefined);
    await driver.keys(texto.split('')).catch(() => undefined);
  }
}

/**
 * Escribe la contraseña pulsando tecla a tecla.
 *
 * Asignar el valor de golpe (`setText`) no es fiable sobre un campo
 * enmascarado: unas veces entra y otras se descarta en silencio, y además no
 * hay forma de leerlo después para comprobarlo, porque el campo devuelve
 * puntos. Con pulsaciones reales el comportamiento es el mismo que el de una
 * persona escribiendo, y la comprobación se hace por el efecto: si la
 * contraseña no llegó, la política sigue marcando problemas.
 */
async function escribirContrasena(driver, indice, texto) {
  const campo = await obtenerCampo(driver, indice);
  await campo.click();
  await campo.clearValue().catch(() => undefined);
  await driver.keys(texto.split(''));
}

async function cerrarTeclado(driver) {
  await driver.hideKeyboard().catch(() => undefined);
  await pausa(600);
  // Al cerrarse el teclado el WebView recoloca su contenido, pero no vuelve a
  // publicar el árbol de accesibilidad hasta que algo se mueve: queda
  // anunciando las coordenadas de cuando el teclado tapaba media pantalla y
  // los toques caen donde ya no hay nada. Un desplazamiento mínimo lo obliga
  // a republicarlo. Diagnosticado comparando el atributo `bounds` del botón
  // con su posición real en la captura.
  await desplazar(driver, 'up', 0.1);
  await pausa(600);
}

/**
 * Pulsa un botón hasta que se note su efecto.
 *
 * No es un reintento sobre la comprobación de la prueba: la condición que se
 * exige es la misma, y si la aplicación no hace su trabajo la prueba falla
 * igual. Lo que se reintenta es el toque, porque el WebView publica las
 * coordenadas de sus nodos con retraso y el primer toque puede caer fuera del
 * botón. Entre intento e intento se mueve mínimamente la vista, que es lo que
 * obliga a Android a republicar el árbol con las posiciones buenas.
 */
async function pulsarHasta(driver, textoBoton, seCumplio, { intentos = 3, espera = 1_200 } = {}) {
  for (let intento = 1; intento <= intentos; intento += 1) {
    await tocarTexto(driver, textoBoton);
    await pausa(espera);
    if (await seCumplio()) {
      return intento;
    }
    await desplazar(driver, 'down', 0.08);
    await desplazar(driver, 'up', 0.08);
    await pausa(500);
  }
  return 0;
}

/**
 * Número de tareas que anuncia la barra superior ("pendientes/total").
 *
 * Es la forma fiable de saber si una tarea se guardó: buscar su título en
 * pantalla no sirve, porque ese mismo texto puede seguir en el campo del
 * formulario o estar ya en la lista, y la comprobación daría el mismo
 * resultado haya pasado lo que haya pasado.
 */
async function totalTareas(driver) {
  const fuente = await driver.getPageSource();
  const marcador = [...fuente.matchAll(/text="(\d+)\/(\d+)"/g)].at(0);
  afirmar(marcador, 'No se encontró el contador de tareas en la barra superior');
  return Number(marcador[2]);
}

async function textoVisible(driver, texto) {
  const elemento = await driver.$(selectorTexto(texto));
  return elemento.isExisting();
}

const ejecutar = promisify(execFile);

/**
 * Guarda el registro del sistema filtrado por la aplicación.
 *
 * Es la otra mitad de la evidencia de depuración: las capturas muestran lo
 * que vio el usuario y el Logcat lo que hizo la aplicación por dentro.
 */
/** Ruta de adb: no suele estar en el PATH en un equipo sin Android Studio. */
function rutaAdb() {
  if (process.env.ADB) {
    return process.env.ADB;
  }
  const candidatos = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    resolve(homedir(), 'Android', 'Sdk'),
    resolve(homedir(), 'AppData', 'Local', 'Android', 'Sdk'),
    resolve(homedir(), 'Library', 'Android', 'sdk'),
  ].filter(Boolean);

  for (const sdk of candidatos) {
    for (const nombre of ['adb.exe', 'adb']) {
      const ruta = resolve(sdk, 'platform-tools', nombre);
      if (existsSync(ruta)) {
        return ruta;
      }
    }
  }
  return 'adb';
}

async function guardarLogcat(etiqueta) {
  const adb = rutaAdb();
  try {
    const { stdout } = await ejecutar(adb, ['-s', UDID, 'logcat', '-d', '-v', 'time'], {
      maxBuffer: 32 * 1024 * 1024,
    });
    const lineas = stdout
      .split(/\r?\n/)
      .filter((linea) => /MisTareas|Capacitor|chromium|todoionic/i.test(linea));
    await writeFile(resolve(CAPTURAS, `logcat-${etiqueta}.txt`), lineas.join('\n'), 'utf8');
    return lineas.length;
  } catch {
    return 0;
  }
}

async function capturar(driver, nombre) {
  await mkdir(CAPTURAS, { recursive: true });
  const archivo = resolve(CAPTURAS, `${nombre}.png`);
  await driver.saveScreenshot(archivo);
  return archivo;
}

/** Crea la cuenta de prueba y espera a la lista de tareas. */
async function crearCuenta(driver) {
  await esperarTexto(driver, 'Crear una cuenta');
  await escribirEnCampo(driver, 0, CUENTA.nombre);
  await escribirEnCampo(driver, 1, CUENTA.correo);
  await escribirContrasena(driver, 2, CUENTA.contrasena);
  await cerrarTeclado(driver);

  const problemas = await driver.$(selectorTexto('Debe tener al menos'));
  afirmar(
    !(await problemas.isExisting()),
    'La contraseña no llegó al formulario: la política sigue marcando problemas',
  );

  // La derivación PBKDF2 con 210.000 iteraciones tarda lo suyo en un
  // emulador, así que se espera de verdad entre intento e intento.
  const entro = await pulsarHasta(
    driver,
    'CREAR CUENTA Y ENTRAR',
    async () => textoVisible(driver, 'Agregar tarea'),
    { intentos: 3, espera: 30_000 },
  );
  afirmar(entro, 'No se pudo crear la cuenta: la aplicación no llegó a la lista de tareas');
}

// --- Casos de prueba -------------------------------------------------------

prueba('la aplicación instalada arranca en la pantalla de acceso', async (driver) => {
  await esperarTexto(driver, 'Crear una cuenta', { tiempo: 40_000 });
  afirmar(await textoVisible(driver, 'ENTRAR'), 'No se ve la pestaña para iniciar sesión');
  afirmar(await textoVisible(driver, 'CREAR CUENTA'), 'No se ve la pestaña para crear la cuenta');
  const lista = await campos(driver);
  afirmar(lista.length === 3, `Se esperaban 3 campos (nombre, correo, clave), hay ${lista.length}`);
});

prueba('crea la cuenta y abre la lista de tareas vacía', async (driver) => {
  await crearCuenta(driver);
  afirmar(
    await textoVisible(driver, 'Aún no tienes tareas registradas'),
    'La lista de tareas no aparece vacía tras crear la cuenta',
  );
});

prueba('agrega una tarea escribiendo con el teclado del dispositivo', async (driver) => {
  const antes = await totalTareas(driver);
  await escribirEnCampo(driver, 0, 'Tarea desde el emulador');
  await escribirEnCampo(driver, 1, 'Creada por Appium');
  await cerrarTeclado(driver);

  const guardada = await pulsarHasta(
    driver,
    'AGREGAR TAREA',
    async () => (await totalTareas(driver)) === antes + 1,
  );
  afirmar(guardada, `La tarea no se guardó: la lista sigue con ${antes} tareas`);
  afirmar(
    await buscarTexto(driver, 'Tarea desde el emulador'),
    'La tarea no aparece en la lista',
  );
  const pendientes = await esperarTexto(driver, 'por enviar');
  const leido = (await pendientes.getText()).trim();
  afirmar(!leido.startsWith('0'), `La tarea no quedó pendiente de sincronizar: "${leido}"`);
});

prueba('registra la ubicación que informa el GPS del dispositivo', async (driver) => {
  await driver.setGeoLocation(UBICACION);
  await tocarTexto(driver, 'AGREGAR UBICACIÓN');

  const chip = await buscarTexto(driver, '-33.4', { tiempo: 40_000 });
  afirmar(chip, 'No se registró ninguna coordenada');
  const leido = await chip.getText();
  afirmar(leido.includes('-70.6'), `Coordenadas leídas: "${leido}"`);
});

prueba('adjunta una foto tomada con la cámara del dispositivo', async (driver) => {
  await tocarTexto(driver, 'ADJUNTAR FOTO');
  await tocarTexto(driver, 'Tomar foto');

  // El obturador pertenece a la aplicación de cámara del sistema.
  const obturadores = [
    '//*[contains(@resource-id, "shutter")]',
    '//*[contains(@resource-id, "capture")]',
    '~Shutter',
    '~Obturador',
  ];
  let disparado = false;
  for (const selector of obturadores) {
    const boton = await driver.$(selector);
    if (await boton.isExisting()) {
      await boton.click();
      disparado = true;
      break;
    }
  }
  afirmar(disparado, 'No se encontró el obturador de la cámara del emulador');

  const aceptar = await driver.$('//*[contains(@resource-id, "done") or contains(@resource-id, "ok")]');
  if (await aceptar.isExisting()) {
    await aceptar.click();
  }

  afirmar(
    await buscarTexto(driver, 'QUITAR FOTO', { tiempo: 40_000 }),
    'La foto no quedó adjunta al formulario',
  );
});

prueba('guarda la tarea con la foto y la ubicación adjuntas', async (driver) => {
  const antes = await totalTareas(driver);
  await escribirEnCampo(driver, 0, 'Tarea con evidencia');
  // Los dos campos son obligatorios: sin descripción el botón de guardar
  // queda deshabilitado y el toque no haría nada.
  await escribirEnCampo(driver, 1, 'Foto y coordenadas adjuntas');
  await cerrarTeclado(driver);

  const guardada = await pulsarHasta(
    driver,
    'AGREGAR TAREA',
    async () => (await totalTareas(driver)) === antes + 1,
  );
  afirmar(guardada, `La tarea con evidencia no se guardó: la lista sigue con ${antes}`);
  afirmar(
    await buscarTexto(driver, 'Tarea con evidencia'),
    'La tarea con evidencia no aparece en la lista',
  );
});

prueba('sin red la tarea queda pendiente y la aplicación lo avisa', async (driver) => {
  await driver.execute('mobile: setConnectivity', { wifi: false, data: false });
  try {
    // La tarea se crea ya sin red: así no hay forma de que se sincronice
    // antes de tiempo y la prueba mida lo que dice medir.
    await desplazar(driver, 'up');
    const antes = await totalTareas(driver);
    await escribirEnCampo(driver, 0, 'Tarea sin red');
    await escribirEnCampo(driver, 1, 'Creada sin red por Appium');
    await cerrarTeclado(driver);
    const guardada = await pulsarHasta(
      driver,
      'AGREGAR TAREA',
      async () => (await totalTareas(driver)) === antes + 1,
    );
    afirmar(guardada, 'No se pudo guardar la tarea sin red');

    await tocarTexto(driver, 'SINCRONIZAR');

    const chip = await esperarTexto(driver, 'por enviar');
    const leido = (await chip.getText()).trim();
    afirmar(!leido.startsWith('0'), `Se esperaban tareas pendientes, se leyó "${leido}"`);
    afirmar(
      await buscarTexto(driver, 'sin conexión'),
      'La aplicación no avisa de que está sin conexión',
    );
  } finally {
    await driver.execute('mobile: setConnectivity', { wifi: true, data: true });
  }
});

prueba('mantiene la sesión al volver desde el segundo plano', async (driver) => {
  await driver.background(3);
  // La prueba anterior pudo dejar la vista abajo: lo que se comprueba aquí es
  // que la sesión sigue abierta, no en qué punto de la página quedó.
  for (let subidas = 0; subidas < 4; subidas += 1) {
    await desplazar(driver, 'up');
  }
  afirmar(
    await textoVisible(driver, 'Agregar tarea'),
    'La aplicación no volvió a la lista de tareas tras el segundo plano',
  );
  afirmar(
    !(await textoVisible(driver, 'Crear una cuenta')),
    'La aplicación perdió la sesión al volver del segundo plano',
  );
});

prueba('la auditoría de seguridad pasa en el dispositivo', async (driver) => {
  const menu = await driver.$('~Abrir menú');
  if (await menu.isExisting()) {
    await menu.click();
  } else {
    // El botón del menú se expone por su etiqueta; si cambia, se toca la
    // esquina superior izquierda de la barra.
    const { width } = await driver.getWindowSize();
    await driver.execute('mobile: clickGesture', { x: Math.round(width * 0.06), y: 190 });
  }

  await tocarTexto(driver, 'Diagnóstico');
  await tocarTexto(driver, 'EJECUTAR AUDITORÍA', { tiempo: 20_000 });

  // El puntaje se lee del aviso que emite la propia aplicación al terminar.
  // Buscar un texto con «%» no sirve: la tarjeta de entorno muestra el uso de
  // memoria del WebView, que también lleva porcentaje.
  await esperarTexto(driver, 'Auditoría completada', { tiempo: 90_000 });
  const fuente = await driver.getPageSource();
  const aviso = fuente.match(/Auditoría completada: (\d+)%/);
  const insignia = [...fuente.matchAll(/text="(\d{1,3}) %"/g)].at(-1);
  const valor = Number(aviso?.[1] ?? insignia?.[1] ?? 0);
  afirmar(valor >= 90, `Puntaje de la auditoría: ${valor}%`);

  // Captura con la lista de controles a la vista, que es la evidencia útil.
  await buscarTexto(driver, 'Auditoría automatizada', { desplazamientos: 6 });
  await capturar(driver, '09-auditoria-resultado');

  // Los controles que no pasaron se anotan junto a las capturas, para no tener
  // que ir a buscarlos a mano en la pantalla.
  const arbol = await driver.getPageSource();
  const controles = [...arbol.matchAll(/text="(M\d+-\d+ · [^"]+)"/g)].map((m) => m[1]);
  if (controles.length) {
    await writeFile(
      resolve(CAPTURAS, 'auditoria-controles.txt'),
      `Puntaje: ${valor} %\n\n${controles.join('\n')}\n`,
      'utf8',
    );
  }

  // El informe completo se guarda como evidencia: la aplicación lo exporta al
  // portapapeles y desde ahí se puede leer y archivar junto a las capturas.
  // El botón de copiar queda al final de la lista de controles: hay que bajar.
  await tocarTexto(driver, 'COPIAR INFORME', { desplazamientos: 12 });
  const informe = await driver.getClipboard().catch(() => '');
  const texto = informe ? Buffer.from(informe, 'base64').toString('utf8') : '';
  if (texto) {
    await mkdir(CAPTURAS, { recursive: true });
    await writeFile(resolve(CAPTURAS, 'auditoria-en-dispositivo.txt'), texto, 'utf8');
  }

  // La plataforma se muestra en la primera tarjeta, más arriba.
  for (let subidas = 0; subidas < 8; subidas += 1) {
    await desplazar(driver, 'up');
  }
  afirmar(
    await textoVisible(driver, 'android'),
    'La aplicación no se reconoce como nativa Android',
  );
});

// --- Ejecución -------------------------------------------------------------

async function principal() {
  if (!existsSync(APK)) {
    console.error(`No existe el APK en ${APK}. Compílalo con:`);
    console.error('  npm run build && npx cap sync android && cd android && ./gradlew assembleDebug');
    process.exit(2);
  }

  // La carpeta de evidencia se vacía: así lo que queda es exactamente lo que
  // produjo esta corrida y no una mezcla con capturas viejas.
  await rm(CAPTURAS, { recursive: true, force: true });
  await mkdir(CAPTURAS, { recursive: true });

  console.log(`Emulador: ${AVD} (${UDID})`);
  console.log(`Paquete : ${APK}\n`);

  const driver = await remote({
    hostname: '127.0.0.1',
    port: PUERTO,
    path: '/',
    logLevel: 'error',
    capabilities: {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:deviceName': AVD,
      'appium:udid': UDID,
      'appium:avd': AVD,
      'appium:app': APK,
      // Los permisos de cámara y ubicación se conceden sin diálogo: aquí se
      // prueba el periférico, y el rechazo del permiso ya está cubierto por
      // las pruebas unitarias de PermisosService.
      'appium:autoGrantPermissions': true,
      // Se reinstala siempre: cada corrida parte de un dispositivo sin cuentas
      // ni tareas, de modo que el resultado no dependa de la corrida anterior.
      'appium:enforceAppInstall': true,
      'appium:avdLaunchTimeout': 300_000,
      'appium:avdReadyTimeout': 300_000,
      'appium:newCommandTimeout': 300,
      'appium:appWaitActivity': '*',
      // Android 15 y posteriores dibujan los diálogos del WebView (la hoja de
      // acción de la cámara, el menú lateral) en una ventana aparte. Sin esto,
      // el árbol que devuelve el servidor sólo trae la ventana activa y esos
      // elementos sencillamente no existen para las pruebas.
      'appium:settings[enableMultiWindows]': true,
      // Y además se piden los nodos que el sistema considera poco
      // importantes o no visibles: la hoja de acción de la cámara se dibuja
      // dentro del WebView y en Android 16 llega al árbol con esas marcas.
      'appium:settings[allowInvisibleElements]': true,
      'appium:settings[ignoreUnimportantViews]': false,
    },
  });

  for (const [indice, caso] of casos.entries()) {
    const numero = String(indice + 1).padStart(2, '0');
    const nombreArchivo = caso.nombre.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const comienzo = Date.now();
    try {
      await caso.cuerpo(driver);
      const ms = Date.now() - comienzo;
      const captura = await capturar(driver, `${numero}-ok-${nombreArchivo}`);
      resultados.push({ nombre: caso.nombre, ok: true, ms, captura });
      console.log(`  OK    ${caso.nombre} (${ms} ms)`);
    } catch (error) {
      const ms = Date.now() - comienzo;
      const captura = await capturar(driver, `${numero}-FALLO-${nombreArchivo}`).catch(() => null);
      const detalle = String(error?.message ?? error);
      resultados.push({ nombre: caso.nombre, ok: false, ms, error: detalle, captura });
      console.log(`  FALLO ${caso.nombre} (${ms} ms)`);
      console.log(`        ${detalle.split('\n')[0]}`);
    }
  }

  const lineasLogcat = await guardarLogcat(ETIQUETA.replace(/[^a-z0-9]+/gi, '-').toLowerCase());

  await driver.deleteSession();

  const fallidos = resultados.filter((r) => !r.ok);
  const informe = {
    ejecutadaEn: new Date().toISOString(),
    emulador: AVD,
    dispositivo: UDID,
    paquete: APK,
    lineasLogcat,
    total: resultados.length,
    aprobadas: resultados.length - fallidos.length,
    fallidas: fallidos.length,
    casos: resultados,
  };
  await mkdir(CAPTURAS, { recursive: true });
  await writeFile(resolve(CAPTURAS, 'informe.json'), JSON.stringify(informe, null, 2), 'utf8');

  console.log(`\n${informe.aprobadas}/${informe.total} pruebas aprobadas en ${ETIQUETA}`);
  console.log(`Capturas e informe en ${CAPTURAS}`);
  process.exit(fallidos.length ? 1 : 0);
}

await principal();
