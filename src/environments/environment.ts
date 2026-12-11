/**
 * Configuración de desarrollo. `angular.json` reemplaza este archivo por
 * `environment.prod.ts` al compilar con la configuración de producción.
 */
export const environment = {
  production: false,

  /**
   * Servicio remoto con el que se sincronizan las tareas.
   *
   * Se usa JSONPlaceholder porque es una API REST pública, estable y sin
   * claves: eso permite que las pruebas automatizadas y la corrección del
   * trabajo se ejecuten en cualquier equipo sin credenciales. La aplicación
   * habla con ella a través de `ApiService`, de modo que cambiar a un backend
   * propio es cambiar esta URL y el mapeo de campos, nada más.
   *
   * La URL es HTTPS a propósito: `ApiService` rechaza cualquier origen que no
   * lo sea, para que ni una configuración equivocada mande datos en claro.
   */
  api: {
    url: 'https://jsonplaceholder.typicode.com',
    tiempoMaximoMs: 8_000,
    reintentos: 2,
    limiteImportacion: 10,
  },

  /** Nivel mínimo del registro. En desarrollo interesa verlo todo. */
  nivelRegistro: 'debug' as const,
};
