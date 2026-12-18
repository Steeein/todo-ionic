import { vi } from 'vitest';

/**
 * Dobles compartidos de los plugins de Capacitor.
 *
 * Por qué están todos en un mismo archivo en lugar de declararse en cada
 * prueba:
 *
 * La suite de Angular compila todos los archivos `*.spec.ts` en un único
 * paquete. En ese escenario, dos archivos que llaman a `vi.mock('@capacitor/
 * camera', ...)` con fábricas distintas se pisan entre sí, y el que gana
 * depende del orden en que el empaquetador los procesa. El síntoma son fallos
 * intermitentes en pruebas que no se tocaron, lo que hace perder horas
 * buscando el error donde no está.
 *
 * La solución es que todas las pruebas compartan exactamente las mismas
 * fábricas. Da igual cuál se registre primero: devuelven el mismo objeto.
 * Cada prueba configura el comportamiento que necesita sobre `dobles` y
 * `reiniciarPlugins()` los devuelve a un estado neutro antes de cada caso.
 */

/** Almacén en memoria que reemplaza al almacenamiento nativo. */
export const bodega = new Map<string, string>();

export const dobles = {
  // @capacitor/camera
  camaraTomarFoto: vi.fn(),
  camaraVerificarPermisos: vi.fn(),
  camaraPedirPermisos: vi.fn(),

  // @capacitor/geolocation
  gpsPosicionActual: vi.fn(),
  gpsVerificarPermisos: vi.fn(),
  gpsPedirPermisos: vi.fn(),

  // @capacitor/motion
  movimientoEscuchar: vi.fn(),
  movimientoQuitarEscuchas: vi.fn(),

  // @capacitor/filesystem
  archivoEscribir: vi.fn(),
  archivoBorrar: vi.fn(),

  // @capacitor/network
  redEstado: vi.fn(),

  // @capacitor/preferences
  prefObtener: vi.fn(async ({ key }: { key: string }) => ({ value: bodega.get(key) ?? null })),
  prefGuardar: vi.fn(async ({ key, value }: { key: string; value: string }) => {
    bodega.set(key, value);
  }),
  prefBorrar: vi.fn(async ({ key }: { key: string }) => {
    bodega.delete(key);
  }),

  // @capacitor/push-notifications
  pushRegistrar: vi.fn(),
  pushVerificarPermisos: vi.fn(),
  pushPedirPermisos: vi.fn(),
  pushEscuchar: vi.fn(),
  pushQuitarEscuchas: vi.fn(),

  // @capacitor/local-notifications
  localProgramar: vi.fn(),
  localCancelar: vi.fn(),
  localPendientes: vi.fn(),
  localVerificarPermisos: vi.fn(),
  localPedirPermisos: vi.fn(),
  localCrearCanal: vi.fn(),
  localEscuchar: vi.fn(),
  localQuitarEscuchas: vi.fn(),

  // @capacitor/share
  compartir: vi.fn(),
  puedeCompartir: vi.fn(),

  // @capacitor/core
  esPlataformaNativa: vi.fn(() => true),
  plataforma: vi.fn(() => 'android'),
  pluginDisponible: vi.fn(() => true),
};

/**
 * Devuelve todos los dobles a un estado neutro: dispositivo Android nativo,
 * sin conexión configurada, almacenamiento vacío. Llamar a esto en el
 * `beforeEach` de cada prueba evita que el estado de un caso se filtre al
 * siguiente.
 */
export function reiniciarPlugins(): void {
  Object.values(dobles).forEach((doble) => doble.mockClear());
  bodega.clear();

  dobles.esPlataformaNativa.mockReturnValue(true);
  dobles.plataforma.mockReturnValue('android');
  dobles.pluginDisponible.mockReturnValue(true);

  dobles.prefObtener.mockImplementation(async ({ key }: { key: string }) => ({
    value: bodega.get(key) ?? null,
  }));
  dobles.prefGuardar.mockImplementation(async ({ key, value }: { key: string; value: string }) => {
    bodega.set(key, value);
  });
  dobles.prefBorrar.mockImplementation(async ({ key }: { key: string }) => {
    bodega.delete(key);
  });

  dobles.redEstado.mockResolvedValue({ connected: true, connectionType: 'wifi' });
  dobles.movimientoEscuchar.mockResolvedValue({ remove: vi.fn() });
  dobles.movimientoQuitarEscuchas.mockResolvedValue(undefined);
  dobles.archivoEscribir.mockResolvedValue({ uri: '/data/foto.jpeg' });
  dobles.archivoBorrar.mockResolvedValue(undefined);

  // Notificaciones: por omisión, permiso concedido y todo funciona. Cada
  // prueba que quiera el caso contrario lo configura explícitamente, que es
  // más legible que un estado inicial pesimista repetido en todas partes.
  dobles.pushVerificarPermisos.mockResolvedValue({ receive: 'granted' });
  dobles.pushPedirPermisos.mockResolvedValue({ receive: 'granted' });
  dobles.pushRegistrar.mockResolvedValue(undefined);
  dobles.pushEscuchar.mockResolvedValue({ remove: vi.fn() });
  dobles.pushQuitarEscuchas.mockResolvedValue(undefined);

  dobles.localVerificarPermisos.mockResolvedValue({ display: 'granted' });
  dobles.localPedirPermisos.mockResolvedValue({ display: 'granted' });
  dobles.localProgramar.mockResolvedValue({ notifications: [] });
  dobles.localCancelar.mockResolvedValue(undefined);
  dobles.localPendientes.mockResolvedValue({ notifications: [] });
  dobles.localCrearCanal.mockResolvedValue(undefined);
  dobles.localEscuchar.mockResolvedValue({ remove: vi.fn() });
  dobles.localQuitarEscuchas.mockResolvedValue(undefined);

  dobles.compartir.mockResolvedValue({ activityType: 'prueba' });
  dobles.puedeCompartir.mockResolvedValue({ value: true });
}

// --- Módulos simulados ---------------------------------------------------
// Cada prueba hace `vi.mock('<plugin>', () => import('.../plugins').then(m => m.<fabrica>()))`,
// de modo que todas obtienen este mismo objeto.

export const camara = () => ({
  Camera: {
    getPhoto: dobles.camaraTomarFoto,
    checkPermissions: dobles.camaraVerificarPermisos,
    requestPermissions: dobles.camaraPedirPermisos,
  },
  CameraResultType: { DataUrl: 'dataUrl', Uri: 'uri', Base64: 'base64' },
  CameraSource: { Camera: 'CAMERA', Photos: 'PHOTOS', Prompt: 'PROMPT' },
});

export const geolocalizacion = () => ({
  Geolocation: {
    getCurrentPosition: dobles.gpsPosicionActual,
    checkPermissions: dobles.gpsVerificarPermisos,
    requestPermissions: dobles.gpsPedirPermisos,
  },
});

export const movimiento = () => ({
  Motion: {
    addListener: dobles.movimientoEscuchar,
    removeAllListeners: dobles.movimientoQuitarEscuchas,
  },
});

export const sistemaDeArchivos = () => ({
  Filesystem: { writeFile: dobles.archivoEscribir, deleteFile: dobles.archivoBorrar },
  Directory: { Data: 'DATA', Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
});

export const red = () => ({
  Network: { getStatus: dobles.redEstado, addListener: vi.fn() },
});

export const preferencias = () => ({
  Preferences: { get: dobles.prefObtener, set: dobles.prefGuardar, remove: dobles.prefBorrar },
});

export const push = () => ({
  PushNotifications: {
    register: dobles.pushRegistrar,
    checkPermissions: dobles.pushVerificarPermisos,
    requestPermissions: dobles.pushPedirPermisos,
    addListener: dobles.pushEscuchar,
    removeAllListeners: dobles.pushQuitarEscuchas,
  },
});

export const locales = () => ({
  LocalNotifications: {
    schedule: dobles.localProgramar,
    cancel: dobles.localCancelar,
    getPending: dobles.localPendientes,
    checkPermissions: dobles.localVerificarPermisos,
    requestPermissions: dobles.localPedirPermisos,
    createChannel: dobles.localCrearCanal,
    addListener: dobles.localEscuchar,
    removeAllListeners: dobles.localQuitarEscuchas,
  },
});

export const compartirPlugin = () => ({
  Share: { share: dobles.compartir, canShare: dobles.puedeCompartir },
});

export const nucleo = () => ({
  // `registerPlugin` lo llaman los propios paquetes de los plugins al
  // importarse. Si el doble no lo expone, cualquier prueba que arrastre
  // indirectamente uno de ellos falla al cargar el archivo, con un error que
  // no apunta a la causa. Devuelve un objeto vacío porque los métodos reales
  // ya los sustituyen las fábricas de más arriba.
  registerPlugin: (_nombre: string, _implementaciones?: unknown) => ({}) as Record<string, unknown>,
  Capacitor: {
    isNativePlatform: dobles.esPlataformaNativa,
    getPlatform: dobles.plataforma,
    isPluginAvailable: dobles.pluginDisponible,
    convertFileSrc: (ruta: string) => `capacitor://${ruta}`,
  },
});
